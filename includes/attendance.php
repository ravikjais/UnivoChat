<?php
/**
 * Attendance & Leave.
 *
 * Two rules keep the numbers honest:
 *
 *   • There is one record per member per date (the primary key of
 *     `attendance_records`), and it is the only place a day of leave exists.
 *     "Used" and "Scheduled" are counted from those records, never stored, so
 *     editing, moving or cancelling a day cannot charge it twice or forget to
 *     give it back. A scheduled day becomes a used one when its date arrives,
 *     without anything having to run.
 *   • What a member is *given* lives in `leave_credits`. A month's Casual Leave
 *     is one row with a unique key on (member, type, month), so crediting the
 *     same month again is refused by the database itself. Nothing expires, so
 *     whatever is left simply carries into the next month.
 *
 *     available = credits − used − scheduled
 *
 * Who may do what: a member with access works on their own past and present
 * days; the manager an admin assigned to them, and every admin, may also
 * schedule leave and manage their access and balances. See att_rights().
 */
require_once __DIR__ . '/functions.php';

const ATT_CODES = [
    'P'   => 'Present',
    'L'   => 'Leave',
    'WFH' => 'Work From Home',
    'WO'  => 'Week Off',
    'H'   => 'Holiday',
    'CO'  => 'Comp-off',
];

/** The balances a member has. 'CO' is drawn on by the CO code, the rest by L. */
const ATT_LEAVES = [
    'CL' => 'Casual Leave',
    'CO' => 'Comp-off',
];

/** Columns of the Excel file and of the copied table. */
const ATT_COLUMNS = ['Date', 'Day', 'Attendance Code', 'Attendance Status', 'Leave Type', 'Holiday / Occasion'];

const ATT_REMIND_ICON = '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">'
    . '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><polyline points="8.5 15 11 17.5 15.5 13"/></svg>';

const ATT_MAX_RANGE = 366;   // days one leave booking may span
const ATT_MAX_DAYS  = 366;   // most days one credit or allocation may carry

/** A refusal the person can read. `confirm` means a manager may go ahead anyway. */
final class AttendanceError extends RuntimeException {
    public bool $confirm;

    public function __construct(string $message, int $status = 422, bool $confirm = false) {
        parent::__construct($message, $status);
        $this->confirm = $confirm;
    }
}

// ─── Availability and dates ───────────────────────────────────────────────────
/** False until setup/install.php has created the tables; the module stays hidden. */
function attendance_available(): bool {
    static $known = null;
    return $known ??= (bool)fetch_one("SHOW TABLES LIKE 'attendance_records'");
}

/** Today in the organisation's timezone (TIMEZONE in config.php). */
function att_today(): string {
    return (new DateTimeImmutable('now', new DateTimeZone(TIMEZONE)))->format('Y-m-d');
}

function att_valid_date(string $date): bool {
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
    return $d && $d->format('Y-m-d') === $date && $date >= '2000-01-01' && $date <= '2100-12-31';
}

function att_valid_month(string $month): bool {
    return (bool)preg_match('/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/', $month);
}

function att_next_month(string $month): string {
    return (new DateTimeImmutable($month . '-01'))->modify('+1 month')->format('Y-m');
}

/** "Wed, 2 Dec 2026" */
function att_date_label(string $date): string {
    return (new DateTimeImmutable($date))->format('D, j M Y');
}

/** 1.5 → "1.5", 2.0 → "2" */
function att_num(float $n): string {
    $n = round($n, 2) + 0.0;
    return rtrim(rtrim(number_format($n, 2, '.', ''), '0'), '.');
}

function att_days_text(float $n): string {
    return att_num($n) . ' day' . (abs($n) == 1.0 ? '' : 's');
}

// ─── Work schedule ────────────────────────────────────────────────────────────
/** @return int[]  Weekly off days, 0 = Sunday … 6 = Saturday. */
function att_week_offs(): array {
    $saved = setting_get('attendance_week_offs');
    if ($saved === null) return ATTENDANCE_WEEK_OFFS;

    $days = array_filter(explode(',', $saved), static fn(string $d): bool => preg_match('/^[0-6]$/', $d) === 1);
    return array_values(array_unique(array_map('intval', $days)));
}

/** @return array<string, string>  date => occasion ('' when it has no name) */
function att_holidays(string $from, string $to): array {
    $map = [];
    foreach (fetch_all(
        'SELECT holiday_date, name FROM attendance_holidays WHERE holiday_date BETWEEN ? AND ? ORDER BY holiday_date',
        [$from, $to]
    ) as $row) {
        $map[$row['holiday_date']] = (string)$row['name'];
    }
    return $map;
}

/** Why nobody is expected to work that day: 'H', 'WO', or '' for a workday. */
function att_off_reason(string $date, array $holidays, array $weekOffs): string {
    if (isset($holidays[$date])) return 'H';
    return in_array((int)(new DateTimeImmutable($date))->format('w'), $weekOffs, true) ? 'WO' : '';
}

// ─── Members, rights and contacts ─────────────────────────────────────────────
function att_member(int $uid): ?array {
    return fetch_one('SELECT * FROM attendance_members WHERE user_id = ?', [$uid]);
}

/**
 * What $actor may do with $uid's attendance.
 *
 * `manage` comes only from being an admin or from an admin having assigned
 * $actor as that member's manager. Being the default contact is not enough:
 * it decides who a question goes to, not whose records somebody may change.
 *
 * @return array{view: bool, self: bool, manage: bool}
 */
function att_rights(int $actor, int $uid, ?array $member = null): array {
    $member ??= att_member($uid);

    $manage = is_admin()
        || ($member && $actor !== $uid && (int)$member['manager_id'] === $actor);
    $self   = $actor === $uid && $member && (int)$member['enabled'] === 1;

    return ['view' => $self || $manage, 'self' => $self, 'manage' => $manage];
}

/** What the client needs on every poll: is there a module, and is today unmarked? */
function att_state(int $uid): array {
    $today = att_today();
    $state = ['access' => false, 'manage' => false, 'admin' => false, 'due' => false, 'today' => $today];
    if (!attendance_available()) return $state;

    $state['access'] = (int)(att_member($uid)['enabled'] ?? 0) === 1;
    $state['admin']  = is_admin();
    $state['manage'] = $state['admin']
        || (bool)fetch_one('SELECT user_id FROM attendance_members WHERE manager_id = ? AND user_id <> ? LIMIT 1', [$uid, $uid]);

    // A holiday, a weekly off or a day of leave is not something to remind about.
    $state['due'] = $state['access']
        && !fetch_one('SELECT user_id FROM attendance_records WHERE user_id = ? AND att_date = ?', [$uid, $today])
        && att_off_reason($today, att_holidays($today, $today), att_week_offs()) === '';

    return $state;
}

/** An account that can be written to, as the client shows it. */
function att_person(int $id): ?array {
    $u = $id > 0
        ? fetch_one("SELECT id, username, full_name, avatar FROM users WHERE id = ? AND status = 'approved'", [$id])
        : null;
    if (!$u) return null;

    $name = $u['full_name'] ?: $u['username'];
    return ['id' => (int)$u['id'], 'name' => $name, 'avatar' => avatar_url($u['avatar'], $name)];
}

/**
 * Who questions go to when a member has no manager of their own.
 *
 * Found by name in the user directory the first time it is needed and kept by
 * id from then on, so renaming the account changes nothing. Two people of that
 * name is a question only an admin can answer, so neither is picked.
 */
function att_default_contact_id(): int {
    $saved = setting_get('attendance_contact_id');
    if ($saved !== null) return (int)$saved;

    $name = ATTENDANCE_CONTACT_NAME;
    $ids  = $name === '' ? [] : fetch_col(
        "SELECT id FROM users
          WHERE status = 'approved' AND (full_name = ? OR full_name LIKE ? OR username = ?)
          LIMIT 2",
        [$name, like_escape($name) . ' %', $name]
    );
    if (count($ids) !== 1) return 0;

    setting_set('attendance_contact_id', (string)$ids[0]);
    return (int)$ids[0];
}

function att_default_contact(): ?array {
    return att_person(att_default_contact_id());
}

/** The member's own manager, or the default contact. Never the member. */
function att_contact(int $uid, ?array $member): ?array {
    foreach ([att_person((int)($member['manager_id'] ?? 0)), att_default_contact()] as $person) {
        if ($person && $person['id'] !== $uid) return $person;
    }
    return null;
}

// ─── Balances ─────────────────────────────────────────────────────────────────
/** @return array<string, array{label: string, credited: float, used: float, scheduled: float, available: float}> */
function att_balances(int $uid, string $today): array {
    $out = [];
    foreach (ATT_LEAVES as $type => $label) {
        $out[$type] = ['label' => $label, 'credited' => 0.0, 'used' => 0.0, 'scheduled' => 0.0, 'available' => 0.0];
    }

    foreach (fetch_all('SELECT leave_type, SUM(amount) AS days FROM leave_credits WHERE user_id = ? GROUP BY leave_type', [$uid]) as $row) {
        if (!isset($out[$row['leave_type']])) continue;   // a type no longer offered
        $out[$row['leave_type']]['credited'] = round((float)$row['days'], 2);
    }
    foreach (fetch_all(
        "SELECT IF(code = 'CO', 'CO', leave_type) AS type, SUM(att_date <= ?) AS used, SUM(att_date > ?) AS scheduled
           FROM attendance_records
          WHERE user_id = ? AND code IN ('L','CO')
          GROUP BY type",
        [$today, $today, $uid]
    ) as $row) {
        if (!isset($out[$row['type']])) continue;
        $out[$row['type']]['used']      = (float)$row['used'];
        $out[$row['type']]['scheduled'] = (float)$row['scheduled'];
    }
    foreach ($out as &$b) {
        $b['available'] = round($b['credited'] - $b['used'] - $b['scheduled'], 2);
    }
    return $out;
}

/**
 * Give a member the monthly Casual Leave they are due, up to and including the
 * month $today is in. Months missed because nobody opened the module are made
 * up here; months spent without access are not (see att_set_access()).
 *
 * Runs inside att_tx(), and safe to run any number of times.
 */
function att_credit_months(array $member, string $today): void {
    $from = (string)($member['credit_from'] ?? '');
    $now  = substr($today, 0, 7);
    if ((int)$member['enabled'] !== 1 || $from === '' || $from > $now) return;

    $uid    = (int)$member['user_id'];
    $amount = (float)$member['cl_monthly'];

    for ($month = $from; $month <= $now; $month = att_next_month($month)) {
        if ($amount <= 0) continue;
        query(
            "INSERT IGNORE INTO leave_credits (user_id, leave_type, amount, month_key, note)
             VALUES (?, 'CL', ?, ?, 'Monthly allocation')",
            [$uid, $amount, $month]
        );
    }
    query('UPDATE attendance_members SET credit_from = ?, updated_at = updated_at WHERE user_id = ?', [att_next_month($now), $uid]);
}

/**
 * Run a change to one member's attendance as one unit.
 *
 * The member's row is locked first, so two changes to the same person queue up
 * behind each other and each sees the balance the other left.
 */
function att_tx(int $uid, string $today, callable $change): mixed {
    query('INSERT IGNORE INTO attendance_members (user_id) VALUES (?)', [$uid]);

    $pdo = db();
    $pdo->beginTransaction();
    try {
        $member = fetch_one('SELECT * FROM attendance_members WHERE user_id = ? FOR UPDATE', [$uid]);
        att_credit_months($member, $today);
        $result = $change($member);
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

/**
 * Refuse a change that would overdraw a balance. A manager may insist: leave
 * taken in advance simply leaves the balance below zero until it is earned.
 */
function att_guard_balance(array $before, array $after, bool $manager, bool $force): void {
    foreach ($after as $type => $b) {
        if ($b['available'] >= 0 || $b['available'] >= $before[$type]['available']) continue;
        if ($manager && $force) continue;

        if ($manager) {
            throw new AttendanceError(
                $b['label'] . ' would go to ' . att_num($b['available']) . '. Available now: '
                . att_days_text($before[$type]['available']) . '. Save anyway?', 409, true
            );
        }
        throw new AttendanceError(
            'Not enough ' . $b['label'] . '. Available: ' . att_days_text(max(0.0, $before[$type]['available']))
            . '. Ask your manager if this looks wrong.'
        );
    }
}

// ─── Recording a day ──────────────────────────────────────────────────────────
/** How a status is written in the change history: "P", "L:CL", "CO". */
function att_value(?array $record): ?string {
    if (!$record) return null;
    return $record['code'] === 'L' ? 'L:' . $record['leave_type'] : $record['code'];
}

/** The readable form of att_value(). */
function att_value_label(?string $value): string {
    if ($value === null) return 'Unmarked';
    [$code, $type] = explode(':', $value) + [1 => ''];
    return ATT_LEAVES[$type] ?? ATT_CODES[$code] ?? $value;
}

function att_record(int $uid, string $date): ?array {
    return fetch_one('SELECT * FROM attendance_records WHERE user_id = ? AND att_date = ?', [$uid, $date]);
}

function att_log(int $uid, string $date, ?string $old, ?string $new, int $by): void {
    if ($old === $new) return;
    query(
        'INSERT INTO attendance_changes (user_id, att_date, old_value, new_value, changed_by) VALUES (?,?,?,?,?)',
        [$uid, $date, $old, $new, $by]
    );
}

function att_write(int $uid, string $date, string $code, ?string $type, ?string $occasion, ?string $booking, int $by): void {
    query(
        'INSERT INTO attendance_records (user_id, att_date, code, leave_type, occasion, booking, created_by, updated_by)
         VALUES (?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE code = VALUES(code), leave_type = VALUES(leave_type), occasion = VALUES(occasion),
                                 booking = VALUES(booking), updated_by = VALUES(updated_by), updated_at = NOW()',
        [$uid, $date, $code, $type, $occasion, $booking, $by, $by]
    );
}

function att_delete(int $uid, string $date): void {
    query('DELETE FROM attendance_records WHERE user_id = ? AND att_date = ?', [$uid, $date]);
}

/** Set one day's attendance. $manager says which rules apply; see att_rights(). */
function att_mark(int $uid, string $date, string $code, string $type, string $occasion, int $by, bool $manager, bool $force, string $today): void {
    if (!att_valid_date($date))        throw new AttendanceError('Choose a valid date.');
    if (!isset(ATT_CODES[$code]))      throw new AttendanceError('Choose an attendance status.');

    $type = $code === 'L' ? $type : null;
    if ($code === 'L' && $type !== 'CL') {
        throw new AttendanceError('Choose a leave type.');
    }
    $occasion = $code === 'H' && $occasion !== '' ? mb_substr($occasion, 0, 100) : null;

    if ($date > $today) {
        if (!$manager) throw new AttendanceError('You can mark this date when it arrives.', 403);
        if (!in_array($code, ['L', 'CO'], true)) throw new AttendanceError('Only leave can be scheduled for a future date.');
    }

    att_tx($uid, $today, static function (array $member) use ($uid, $date, $code, $type, $occasion, $by, $manager, $force, $today): void {
        if ((int)$member['enabled'] !== 1) throw new AttendanceError('Attendance access is off for this member.', 403);

        $old = att_record($uid, $date);
        $new = $code === 'L' ? 'L:' . $type : $code;
        if ($old && att_value($old) === $new && ($old['occasion'] ?? null) === $occasion) return;

        if (in_array($code, ['L', 'CO'], true)) {
            $reason = att_off_reason($date, att_holidays($date, $date), att_week_offs());
            if ($reason !== '') {
                throw new AttendanceError('This is a ' . ($reason === 'H' ? 'holiday' : 'weekly off') . ', so no leave is needed.');
            }
        }

        // A booked day that changes type no longer belongs with the rest of its booking.
        $booking = $old && att_value($old) === $new ? $old['booking'] : null;
        if ($date > $today) $booking ??= bin2hex(random_bytes(8));

        $before = att_balances($uid, $today);
        att_write($uid, $date, $code, $type, $occasion, $booking, $by);
        att_log($uid, $date, att_value($old), $new, $by);
        att_guard_balance($before, att_balances($uid, $today), $manager, $force);
    });
}

/** Remove one day's record: it goes back to unmarked, and any leave is returned. */
function att_clear(int $uid, string $date, int $by, string $today): void {
    if (!att_valid_date($date)) throw new AttendanceError('Choose a valid date.');

    att_tx($uid, $today, static function (array $member) use ($uid, $date, $by): void {
        if ((int)$member['enabled'] !== 1) throw new AttendanceError('Attendance access is off for this member.', 403);
        $old = att_record($uid, $date);
        if (!$old) return;
        att_delete($uid, $date);
        att_log($uid, $date, att_value($old), null, $by);
    });
}

// ─── Scheduled leave ──────────────────────────────────────────────────────────
/** @return array<string, array>  The still-upcoming days of one booking, by date. */
function att_booking_days(int $uid, string $booking, string $today): array {
    $rows = fetch_all(
        'SELECT * FROM attendance_records WHERE user_id = ? AND booking = ? AND att_date > ? ORDER BY att_date',
        [$uid, $booking, $today]
    );
    return array_column($rows, null, 'att_date');
}

/**
 * What booking this range would do, day by day: charged, or why not.
 *
 * $booking is the one being edited; its own upcoming days are about to be
 * replaced, so they are not in the way.
 *
 * @return array{days: array<int, array>, total: int, conflicts: string[]}
 */
function att_plan(int $uid, string $type, string $from, string $to, string $booking, string $today): array {
    if (!isset(ATT_LEAVES[$type]))                        throw new AttendanceError('Choose a leave type.');
    if (!att_valid_date($from) || !att_valid_date($to))   throw new AttendanceError('Choose the start and end dates.');
    if ($to < $from)                                      throw new AttendanceError('The end date is before the start date.');
    if ($from < $today)                                   throw new AttendanceError('Leave can be scheduled from today onwards. Open a past date in the calendar to correct it.');

    $start = new DateTimeImmutable($from);
    $span  = (int)$start->diff(new DateTimeImmutable($to))->days + 1;
    if ($span > ATT_MAX_RANGE) throw new AttendanceError('A booking can cover at most ' . ATT_MAX_RANGE . ' days.');

    $holidays = att_holidays($from, $to);
    $weekOffs = att_week_offs();
    $taken    = array_column(fetch_all(
        'SELECT * FROM attendance_records WHERE user_id = ? AND att_date BETWEEN ? AND ?',
        [$uid, $from, $to]
    ), null, 'att_date');

    $plan = ['days' => [], 'total' => 0, 'conflicts' => []];
    for ($i = 0; $i < $span; $i++) {
        $date   = $start->modify("+$i day")->format('Y-m-d');
        $reason = att_off_reason($date, $holidays, $weekOffs);
        $record = $taken[$date] ?? null;
        if ($record && $booking !== '' && $record['booking'] === $booking && $date > $today) $record = null;

        $note = '';
        if ($reason === 'H')      $note = 'Holiday' . ($holidays[$date] !== '' ? ': ' . $holidays[$date] : '');
        elseif ($reason === 'WO') $note = 'Week Off';
        elseif ($record)          $note = 'Already ' . ($date > $today ? 'booked as ' : 'marked ') . att_value_label(att_value($record));

        $charged = $note === '';
        if ($charged) $plan['total']++;
        if ($reason === '' && $record) $plan['conflicts'][] = att_date_label($date) . ': ' . lcfirst($note);

        $plan['days'][] = ['date' => $date, 'label' => att_date_label($date), 'charged' => $charged, 'note' => $note];
    }
    return $plan;
}

/** The balance a plan would leave, for the preview. */
function att_plan_available(int $uid, string $type, array $plan, string $booking, string $today): float {
    $available = att_balances($uid, $today)[$type]['available'];
    foreach ($booking !== '' ? att_booking_days($uid, $booking, $today) : [] as $row) {
        $rowType = $row['code'] === 'CO' ? 'CO' : $row['leave_type'];
        if ($rowType === $type) $available += 1;
    }
    return round($available - $plan['total'], 2);
}

/**
 * Book leave, or (with $booking) change what an existing booking covers. Days
 * of it that have already come are history and stay as they are.
 *
 * @return int Days charged.
 */
function att_schedule(int $uid, string $type, string $from, string $to, string $booking, int $by, bool $force, string $today): int {
    return att_tx($uid, $today, static function (array $member) use ($uid, $type, $from, $to, $booking, $by, $force, $today): int {
        if ((int)$member['enabled'] !== 1) throw new AttendanceError('Attendance access is off for this member.', 403);

        $old = [];
        if ($booking !== '') {
            $old = att_booking_days($uid, $booking, $today);
            if (!$old) throw new AttendanceError('That leave is no longer scheduled. Reload and try again.', 404);
        }

        $plan = att_plan($uid, $type, $from, $to, $booking, $today);
        if ($plan['conflicts']) {
            throw new AttendanceError('Some dates are already taken. ' . implode('; ', array_slice($plan['conflicts'], 0, 3))
                . (count($plan['conflicts']) > 3 ? ' and ' . (count($plan['conflicts']) - 3) . ' more' : '') . '.');
        }
        if ($plan['total'] === 0) throw new AttendanceError('There are no working days in this range.');

        $before  = att_balances($uid, $today);
        $code    = $type === 'CO' ? 'CO' : 'L';
        $value   = $type === 'CO' ? 'CO' : 'L:' . $type;
        $id      = $booking !== '' ? $booking : bin2hex(random_bytes(8));
        $charged = [];

        foreach ($plan['days'] as $day) {
            if ($day['charged']) $charged[$day['date']] = true;
        }
        foreach ($old as $date => $row) {
            if (isset($charged[$date])) continue;
            att_delete($uid, $date);
            att_log($uid, $date, att_value($row), null, $by);
        }
        foreach (array_keys($charged) as $date) {
            if (att_value($old[$date] ?? null) === $value) continue;
            att_write($uid, $date, $code, $code === 'L' ? $type : null, null, $id, $by);
            att_log($uid, $date, att_value($old[$date] ?? null), $value, $by);
        }

        att_guard_balance($before, att_balances($uid, $today), true, $force);
        return $plan['total'];
    });
}

/** @return int Days returned to the balance. */
function att_cancel(int $uid, string $booking, int $by, string $today): int {
    return att_tx($uid, $today, static function (array $member) use ($uid, $booking, $by, $today): int {
        if ((int)$member['enabled'] !== 1) throw new AttendanceError('Attendance access is off for this member.', 403);

        $days = att_booking_days($uid, $booking, $today);
        if (!$days) throw new AttendanceError('That leave is no longer scheduled. Reload and try again.', 404);
        foreach ($days as $date => $row) {
            att_delete($uid, $date);
            att_log($uid, $date, att_value($row), null, $by);
        }
        return count($days);
    });
}

/** Upcoming leave, one entry per booking. */
function att_upcoming(int $uid, string $today): array {
    $out = [];
    foreach (fetch_all(
        "SELECT att_date, code, leave_type, booking FROM attendance_records
          WHERE user_id = ? AND att_date > ? AND code IN ('L','CO') ORDER BY att_date",
        [$uid, $today]
    ) as $row) {
        $type = $row['code'] === 'CO' ? 'CO' : $row['leave_type'];
        $key  = ($row['booking'] ?: $row['att_date']) . $type;
        $out[$key] ??= [
            'booking' => (string)$row['booking'], 'type' => $type, 'label' => ATT_LEAVES[$type] ?? ATT_CODES['L'],
            'from' => $row['att_date'], 'to' => $row['att_date'], 'days' => 0,
        ];
        $out[$key]['to'] = $row['att_date'];
        $out[$key]['days']++;
    }
    foreach ($out as &$b) {
        $b['when'] = $b['from'] === $b['to']
            ? att_date_label($b['from'])
            : att_date_label($b['from']) . ' – ' . att_date_label($b['to']);
    }
    return array_values($out);
}

// ─── Access, allocations and credits ──────────────────────────────────────────
/**
 * Turn a member's access on or off. Off keeps every record, booking and credit;
 * on again picks them up where they were, crediting from that month onwards.
 */
function att_set_access(int $uid, bool $on, int $by, string $today): void {
    $user = fetch_one('SELECT status FROM users WHERE id = ?', [$uid]);
    if (!$user) throw new AttendanceError('That member was not found.', 404);
    if ($on && $user['status'] !== 'approved') throw new AttendanceError('This account is not active, so access cannot be turned on.');

    att_tx($uid, $today, static function (array $member) use ($uid, $on, $by, $today): void {
        if (((int)$member['enabled'] === 1) === $on) return;

        if ($on) {
            query(
                'UPDATE attendance_members SET enabled = 1, credit_from = ?, updated_by = ?, updated_at = NOW() WHERE user_id = ?',
                [substr($today, 0, 7), $by, $uid]
            );
            query('INSERT INTO attendance_access (user_id, start_date, opened_by) VALUES (?,?,?)', [$uid, $today, $by]);
            att_credit_months(att_member($uid), $today);
            return;
        }
        query('UPDATE attendance_members SET enabled = 0, updated_by = ?, updated_at = NOW() WHERE user_id = ?', [$by, $uid]);
        query('UPDATE attendance_access SET end_date = ?, closed_by = ? WHERE user_id = ? AND end_date IS NULL', [$today, $by, $uid]);
    });
}

/**
 * Set how much Casual Leave a member earns each month. It applies from the
 * current month, whose one credit is changed to match; earlier months keep what
 * they were given.
 */
function att_set_allocation(int $uid, float $days, int $by, bool $force, string $today): void {
    if ($days < 0 || $days > 31) throw new AttendanceError('Enter a monthly allocation between 0 and 31 days.');

    att_tx($uid, $today, static function (array $member) use ($uid, $days, $by, $force, $today): void {
        $before = att_balances($uid, $today);
        query('UPDATE attendance_members SET cl_monthly = ?, updated_by = ?, updated_at = NOW() WHERE user_id = ?', [$days, $by, $uid]);

        if ((int)$member['enabled'] === 1) {
            query(
                "INSERT INTO leave_credits (user_id, leave_type, amount, month_key, note, created_by)
                 VALUES (?, 'CL', ?, ?, 'Monthly allocation', ?)
                 ON DUPLICATE KEY UPDATE amount = VALUES(amount), created_by = VALUES(created_by)",
                [$uid, $days, substr($today, 0, 7), $by]
            );
        }
        att_guard_balance($before, att_balances($uid, $today), true, $force);
    });
}

/** Add (or, with a negative number, take back) days of any leave type. */
function att_adjust(int $uid, string $type, float $days, string $note, int $by, string $today): void {
    if (!isset(ATT_LEAVES[$type]))          throw new AttendanceError('Choose a leave type.');
    if ($days == 0.0)                       throw new AttendanceError('Enter the number of days to add or remove.');
    if (abs($days) > ATT_MAX_DAYS)          throw new AttendanceError('Enter at most ' . ATT_MAX_DAYS . ' days.');

    att_tx($uid, $today, static function () use ($uid, $type, $days, $note, $by, $today): void {
        $available = att_balances($uid, $today)[$type]['available'];
        if ($days < 0 && $available + $days < 0) {
            throw new AttendanceError('Only ' . att_days_text(max(0.0, $available)) . ' of ' . ATT_LEAVES[$type] . ' can be removed.');
        }
        query(
            'INSERT INTO leave_credits (user_id, leave_type, amount, note, created_by) VALUES (?,?,?,?,?)',
            [$uid, $type, $days, $note === '' ? null : mb_substr($note, 0, 160), $by]
        );
    });
}

function att_set_manager(int $uid, int $manager, int $by): void {
    if ($manager === $uid) throw new AttendanceError('A member cannot be their own manager.');
    if ($manager > 0 && !att_person($manager)) throw new AttendanceError('Choose an active account as the manager.');
    if (!fetch_one('SELECT id FROM users WHERE id = ?', [$uid])) throw new AttendanceError('That member was not found.', 404);

    query('INSERT IGNORE INTO attendance_members (user_id) VALUES (?)', [$uid]);
    query('UPDATE attendance_members SET manager_id = ?, updated_by = ?, updated_at = NOW() WHERE user_id = ?', [$manager ?: null, $by, $uid]);
}

/** Upcoming leave that now falls on a day off, after a schedule change. */
function att_stranded_leave(string $today): array {
    $rows = fetch_all(
        "SELECT r.att_date, u.full_name FROM attendance_records r JOIN users u ON u.id = r.user_id
          WHERE r.att_date > ? AND r.code IN ('L','CO') ORDER BY r.att_date LIMIT 1000",
        [$today]
    );
    if (!$rows) return [];

    $holidays = att_holidays($rows[0]['att_date'], end($rows)['att_date']);
    $weekOffs = att_week_offs();
    $out = [];
    foreach ($rows as $r) {
        if (att_off_reason($r['att_date'], $holidays, $weekOffs) !== '') {
            $out[] = $r['full_name'] . ', ' . att_date_label($r['att_date']);
        }
    }
    return $out;
}

// ─── A month ──────────────────────────────────────────────────────────────────
/**
 * Every day of a month as the calendar, the Excel file and the copied table all
 * show it.
 *
 * `state` is one of: marked (a record), auto (a holiday or weekly off nobody
 * had to mark), unmarked (a record is expected), upcoming, or none (before the
 * member had access).
 */
function att_days(int $uid, string $month, string $today): array {
    $first = new DateTimeImmutable($month . '-01');
    $from  = $first->format('Y-m-d');
    $to    = $first->format('Y-m-t');

    $holidays = att_holidays($from, $to);
    $weekOffs = att_week_offs();
    $records  = array_column(fetch_all(
        'SELECT r.*, u.full_name AS by_name, u.username AS by_username
           FROM attendance_records r LEFT JOIN users u ON u.id = r.updated_by
          WHERE r.user_id = ? AND r.att_date BETWEEN ? AND ?',
        [$uid, $from, $to]
    ), null, 'att_date');
    $periods  = fetch_all('SELECT start_date, end_date FROM attendance_access WHERE user_id = ?', [$uid]);

    $days = [];
    for ($d = $first; $d->format('Y-m-d') <= $to; $d = $d->modify('+1 day')) {
        $date   = $d->format('Y-m-d');
        $off    = att_off_reason($date, $holidays, $weekOffs);
        $record = $records[$date] ?? null;

        $hadAccess = false;
        foreach ($periods as $p) {
            if ($date >= $p['start_date'] && ($p['end_date'] === null || $date <= $p['end_date'])) $hadAccess = true;
        }

        $code = $record['code'] ?? ($off !== '' ? $off : null);
        if ($record)             $state = 'marked';
        elseif ($off !== '')     $state = 'auto';
        elseif ($date > $today)  $state = 'upcoming';
        else                     $state = $hadAccess ? 'unmarked' : 'none';

        $type      = $code === 'CO' ? 'CO' : ($record['leave_type'] ?? null);
        $scheduled = $record && $date > $today;
        $status    = $code !== null
            ? ATT_CODES[$code] . ($scheduled ? ' (Scheduled)' : '')
            : ['unmarked' => 'Unmarked', 'upcoming' => 'Upcoming', 'none' => 'No record'][$state];

        $days[] = [
            'date'      => $date,
            'day'       => (int)$d->format('j'),
            'weekday'   => $d->format('l'),
            'code'      => $code,
            'state'     => $state,
            'status'    => $status,
            'type'      => $type,
            'leave'     => $type ? (ATT_LEAVES[$type] ?? ATT_CODES['L']) : '',
            'occasion'  => ($holidays[$date] ?? '') !== '' ? $holidays[$date] : (string)($record['occasion'] ?? ''),
            'off'       => $off,
            'scheduled' => $scheduled,
            'booking'   => $scheduled ? (string)$record['booking'] : '',
            'changed'   => $record ? [
                'by' => $record['by_name'] ?: ($record['by_username'] ?: 'A deleted account'),
                'at' => date('j M Y, g:i A', strtotime($record['updated_at'])),
            ] : null,
        ];
    }
    return $days;
}

/** The rows under ATT_COLUMNS, from att_days(). */
function att_rows(array $days): array {
    return array_map(static fn(array $d): array => [
        $d['date'], $d['weekday'], (string)$d['code'], $d['status'], $d['leave'], $d['occasion'],
    ], $days);
}

/** Which codes $rights allows on a day. Empty means it can only be looked at. */
function att_options(array $day, array $rights, bool $enabled, string $today): array {
    if (!$enabled) return [];
    if ($day['date'] > $today) {
        return $rights['manage'] && $day['off'] === '' ? ['L', 'CO'] : [];
    }
    if (!$rights['self'] && !$rights['manage']) return [];

    $codes = array_keys(ATT_CODES);
    // Nobody is charged leave for a day they were not expected to work.
    return $day['off'] === '' ? $codes : array_values(array_diff($codes, ['L', 'CO']));
}

/** Everything the calendar needs about one member and month. */
function att_month(int $uid, string $month, int $actor, array $rights, string $today): array {
    $member = att_tx($uid, $today, static fn(array $m): array => $m);
    $user   = fetch_one('SELECT id, username, full_name, avatar, status FROM users WHERE id = ?', [$uid]);
    $name   = $user['full_name'] ?: $user['username'];
    $on     = (int)$member['enabled'] === 1;
    $days   = att_days($uid, $month, $today);
    $rows   = att_rows($days);

    foreach ($days as &$day) {
        $day['options'] = att_options($day, $rights, $on, $today);
    }
    unset($day);

    return [
        'today'    => $today,
        'month'    => $month,
        'title'    => (new DateTimeImmutable($month . '-01'))->format('F Y'),
        'member'   => [
            'id'         => $uid,
            'name'       => $name,
            'username'   => $user['username'],
            'avatar'     => avatar_url($user['avatar'], $name),
            'self'       => $uid === $actor,
            'enabled'    => $on,
            'active'     => $user['status'] === 'approved',
            'manage'     => $rights['manage'],
            'monthly'    => (float)$member['cl_monthly'],
            'manager_id' => (int)$member['manager_id'],
        ],
        'contact'  => att_contact($uid, $member),
        'balances' => att_balances($uid, $today),
        'days'     => $days,
        'columns'  => ATT_COLUMNS,
        'rows'     => $rows,
        'upcoming' => att_upcoming($uid, $today),
    ];
}

/** Everybody $actor may manage, for the member selector. */
function att_team(int $actor, string $today): array {
    $admin = is_admin();
    $rows  = fetch_all(
        'SELECT u.id, u.username, u.full_name, u.avatar, u.status,
                m.enabled, m.manager_id, mu.full_name AS manager_name,
                r.code, r.leave_type
           FROM users u
           LEFT JOIN attendance_members m ON m.user_id = u.id
           LEFT JOIN users mu ON mu.id = m.manager_id
           LEFT JOIN attendance_records r ON r.user_id = u.id AND r.att_date = ?
          WHERE ' . ($admin
            ? "(u.status = 'approved' OR EXISTS (SELECT 1 FROM attendance_access a WHERE a.user_id = u.id))"
            : 'm.manager_id = ? AND u.id <> ?') . '
          ORDER BY u.full_name, u.id',
        $admin ? [$today] : [$today, $actor, $actor]
    );
    $off = att_off_reason($today, att_holidays($today, $today), att_week_offs());

    return array_map(static function (array $u) use ($off): array {
        $name    = $u['full_name'] ?: $u['username'];
        $enabled = (int)$u['enabled'] === 1;
        $code    = $u['code'] ?? ($off !== '' ? $off : null);
        return [
            'id'       => (int)$u['id'],
            'name'     => $name,
            'username' => $u['username'],
            'avatar'   => avatar_url($u['avatar'], $name),
            'enabled'  => $enabled,
            'active'   => $u['status'] === 'approved',
            'manager'  => (string)($u['manager_name'] ?? ''),
            'code'     => $enabled ? $code : null,
            'today'    => !$enabled ? 'No access'
                : ($u['code'] ? att_value_label(att_value($u)) : ($code ? ATT_CODES[$code] : 'Unmarked today')),
        ];
    }, $rows);
}

/** What a member has been given, newest first. */
function att_credits(int $uid): array {
    return array_map(static fn(array $c): array => [
        'type'   => ATT_LEAVES[$c['leave_type']] ?? ATT_CODES['L'],
        'amount' => ((float)$c['amount'] > 0 ? '+' : '') . att_num((float)$c['amount']),
        'note'   => $c['month_key'] !== null
            ? 'Monthly allocation, ' . (new DateTimeImmutable($c['month_key'] . '-01'))->format('F Y')
            : (string)$c['note'],
        'by'     => (string)$c['full_name'],
        'at'     => date('j M Y', strtotime($c['created_at'])),
    ], fetch_all(
        'SELECT c.*, u.full_name FROM leave_credits c LEFT JOIN users u ON u.id = c.created_by
          WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 60',
        [$uid]
    ));
}

/** Who changed one day, and from what to what, newest first. */
function att_history(int $uid, string $date): array {
    return array_map(static fn(array $c): array => [
        'from' => att_value_label($c['old_value']),
        'to'   => att_value_label($c['new_value']),
        'by'   => $c['full_name'] ?: 'A deleted account',
        'at'   => date('j M Y, g:i A', strtotime($c['changed_at'])),
    ], fetch_all(
        'SELECT c.*, u.full_name FROM attendance_changes c LEFT JOIN users u ON u.id = c.changed_by
          WHERE c.user_id = ? AND c.att_date = ? ORDER BY c.id DESC LIMIT 20',
        [$uid, $date]
    ));
}

// ─── The reminder on the pages outside the chat ───────────────────────────────
/** The sticky button for profile.php and the admin panel; the chat has its own. */
function att_reminder_link(): string {
    if (!att_state(current_uid())['due']) return '';
    return '<a class="att-remind att-remind-float" href="' . e(base_url('dashboard.php?attendance=today')) . '">'
         . ATT_REMIND_ICON . 'Mark today’s attendance</a>';
}
