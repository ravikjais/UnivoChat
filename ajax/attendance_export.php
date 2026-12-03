<?php
/**
 * One member's month as an Excel file: the same rows the calendar's "Copy table"
 * puts on the clipboard.
 */
require_once __DIR__ . '/../includes/api.php';
require_once __DIR__ . '/../includes/attendance.php';
require_once __DIR__ . '/../includes/xlsx.php';
require_approved();

$me    = current_uid();
$uid   = api_int('uid', $me);
$month = api_str('month');

if (!attendance_available()) {
    json_response(['error' => 'Attendance & Leave is not set up yet.'], 404);
}
$user = fetch_one('SELECT username, full_name FROM users WHERE id = ?', [$uid]);
if (!$user || !att_rights($me, $uid)['view']) {
    json_response(['error' => 'You do not have access to this attendance.', 'denied' => true], 403);
}
if (!att_valid_month($month)) {
    json_response(['error' => 'Choose a valid month.'], 422);
}

$file = xlsx_build(
    (new DateTimeImmutable($month . '-01'))->format('M Y'),
    ATT_COLUMNS,
    [14, 13, 18, 24, 16, 34],
    att_rows(att_days($uid, $month, att_today()))
);

// Somebody else's month is named after them, so two exports do not collide.
$name = 'Attendance-' . $month;
if ($uid !== $me) {
    $name .= '-' . (trim((string)preg_replace('/[^A-Za-z0-9]+/', '-', $user['full_name'] ?: $user['username']), '-') ?: 'member-' . $uid);
}

header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
header('Content-Disposition: attachment; filename="' . $name . '.xlsx"');
header('Content-Length: ' . strlen($file));
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');
echo $file;
