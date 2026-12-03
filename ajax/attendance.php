<?php
/**
 * Attendance & Leave. The rules live in includes/attendance.php; this decides
 * who may ask for what.
 *
 *   GET   month       one member's month            own (with access) or managed
 *         history     changes to one day            own (with access) or managed
 *         team        members I manage              managers and admins
 *         leave       credits and settings          managed
 *         preview     what a booking would charge   managed
 *         settings    work schedule and contact     admins
 *   POST  mark        set a day                     own (not future) or managed
 *         clear       remove a day's record         managed
 *         schedule    book or change leave          managed
 *         cancel      cancel booked leave           managed
 *         access      turn access on or off         managed
 *         allocation  monthly Casual Leave          managed
 *         adjust      add or remove days            managed
 *         manager     assign a manager              admins
 *         week_offs, contact, holiday, holiday_delete   admins
 */
require_once __DIR__ . '/../includes/api.php';
require_once __DIR__ . '/../includes/attendance.php';
require_approved();

if (!attendance_available()) {
    json_response(['error' => 'Attendance & Leave is not set up yet.'], 404);
}

$me     = current_uid();
$uid    = api_int('uid', $me);
$action = api_str('action', 'month');
$today  = att_today();
$reads  = ['month', 'history', 'team', 'leave', 'preview', 'settings'];

if (!in_array($action, $reads, true)) {
    api_require_post();
    api_require_csrf();
}

$deny = static function (): never {
    json_response(['error' => 'You do not have access to this attendance.', 'denied' => true], 403);
};
$need_admin  = static function () use ($deny): void { if (!is_admin()) $deny(); };
// Somebody else's id and one that does not exist are refused alike.
$rights      = att_rights($me, $uid);
$need_manage = static function () use ($rights, $deny, $uid): void {
    if (!$rights['manage']) $deny();
    if (!fetch_one('SELECT id FROM users WHERE id = ?', [$uid])) $deny();
};
$need_view   = static function () use ($rights, $deny, $uid): void {
    if (!$rights['view']) $deny();
    if (!fetch_one('SELECT id FROM users WHERE id = ?', [$uid])) $deny();
};
$number = static function (string $key): float {
    $value = api_str($key);
    if (!preg_match('/^[+-]?\d{1,4}(\.\d{1,2})?$/', $value)) {
        throw new AttendanceError('Enter a number of days, such as 1 or 1.5.');
    }
    return (float)$value;
};

/** Saved. `state` lets the page drop the reminder without waiting for a poll. */
$saved = static function (array $extra = []) use ($me): never {
    json_response(['ok' => true, 'state' => att_state($me)] + $extra);
};

try {
    switch ($action) {
        case 'month':
            $need_view();
            $month = api_str('month', substr($today, 0, 7));
            if (!att_valid_month($month)) throw new AttendanceError('Choose a valid month.');
            json_response(att_month($uid, $month, $me, $rights, $today) + ['state' => att_state($me)]);

        case 'history':
            $need_view();
            $date = api_str('date');
            if (!att_valid_date($date)) throw new AttendanceError('Choose a valid date.');
            json_response(['changes' => att_history($uid, $date)]);

        case 'team':
            $state = att_state($me);
            if (!$state['manage']) $deny();
            json_response(['members' => att_team($me, $today), 'state' => $state]);

        case 'leave':
            $need_manage();
            $member = att_member($uid);
            json_response([
                'monthly'    => (float)($member['cl_monthly'] ?? 0),
                'manager_id' => (int)($member['manager_id'] ?? 0),
                'balances'   => att_balances($uid, $today),
                'credits'    => att_credits($uid),
                'default'    => att_default_contact(),
                // Only an admin assigns managers, so only an admin needs the list.
                'people'     => is_admin() ? array_map(
                    static fn(array $u): array => ['id' => (int)$u['id'], 'name' => $u['full_name'] ?: $u['username']],
                    fetch_all("SELECT id, username, full_name FROM users WHERE status = 'approved' AND id <> ? ORDER BY full_name", [$uid])
                ) : [],
            ]);

        case 'preview':
            $need_manage();
            $type = api_str('type');
            $plan = att_plan($uid, $type, api_str('from'), api_str('to'), api_str('booking'), $today);
            json_response($plan + ['available' => att_plan_available($uid, $type, $plan, api_str('booking'), $today)]);

        case 'mark':
            $need_view();
            // A manager's rules apply to people they manage, themselves included
            // when they are an admin.
            att_mark(
                $uid, api_str('date'), api_str('code'), api_str('leave_type'), api_str('occasion'),
                $me, $rights['manage'], api_bool('force'), $today
            );
            $saved();

        case 'clear':
            $need_manage();
            att_clear($uid, api_str('date'), $me, $today);
            $saved();

        case 'schedule':
            $need_manage();
            $days = att_schedule($uid, api_str('type'), api_str('from'), api_str('to'), api_str('booking'), $me, api_bool('force'), $today);
            $saved(['days' => $days]);

        case 'cancel':
            $need_manage();
            $saved(['days' => att_cancel($uid, api_str('booking'), $me, $today)]);

        case 'access':
            $need_manage();
            att_set_access($uid, api_bool('enabled'), $me, $today);
            $saved();

        case 'allocation':
            $need_manage();
            att_set_allocation($uid, $number('days'), $me, api_bool('force'), $today);
            $saved();

        case 'adjust':
            $need_manage();
            att_adjust($uid, api_str('type'), $number('days'), api_str('note'), $me, $today);
            $saved();

        case 'manager':
            $need_admin();
            att_set_manager($uid, api_int('manager_id'), $me);
            $saved();

        case 'settings':
            $need_admin();
            json_response([
                'week_offs' => att_week_offs(),
                'timezone'  => TIMEZONE,
                'contact'   => att_default_contact(),
                'people'    => array_map(
                    static fn(array $u): array => ['id' => (int)$u['id'], 'name' => $u['full_name'] ?: $u['username']],
                    fetch_all("SELECT id, username, full_name FROM users WHERE status = 'approved' ORDER BY full_name")
                ),
                'holidays'  => array_map(
                    static fn(array $h): array => [
                        'date' => $h['holiday_date'], 'label' => att_date_label($h['holiday_date']), 'name' => (string)$h['name'],
                    ],
                    fetch_all('SELECT holiday_date, name FROM attendance_holidays ORDER BY holiday_date DESC LIMIT 500')
                ),
            ]);

        case 'week_offs':
            $need_admin();
            $days = array_values(array_unique(array_filter(
                explode(',', api_str('days')), static fn(string $d): bool => preg_match('/^[0-6]$/', $d) === 1
            )));
            if (count($days) === 7) throw new AttendanceError('Leave at least one working day.');
            setting_set('attendance_week_offs', implode(',', $days));
            $saved(['stranded' => att_stranded_leave($today)]);

        case 'contact':
            $need_admin();
            $id = api_int('contact_id');
            if (!att_person($id)) throw new AttendanceError('Choose an active account as the contact.');
            setting_set('attendance_contact_id', (string)$id);
            $saved();

        case 'holiday':
            $need_admin();
            $date = api_str('date');
            if (!att_valid_date($date)) throw new AttendanceError('Choose the holiday date.');
            $name = mb_substr(api_str('name'), 0, 100);
            query(
                'INSERT INTO attendance_holidays (holiday_date, name, created_by) VALUES (?,?,?)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), created_by = VALUES(created_by)',
                [$date, $name === '' ? null : $name, $me]
            );
            $saved(['stranded' => att_stranded_leave($today)]);

        case 'holiday_delete':
            $need_admin();
            query('DELETE FROM attendance_holidays WHERE holiday_date = ?', [api_str('date')]);
            $saved();

        default:
            json_response(['error' => 'Unknown action.'], 400);
    }
} catch (AttendanceError $e) {
    json_response(array_filter(['error' => $e->getMessage(), 'confirm' => $e->confirm]), $e->getCode());
}
