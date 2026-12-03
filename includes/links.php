<?php
/**
 * Shared Links — every web address in the conversations somebody can read,
 * gathered into one table (ajax/links.php).
 *
 * Nothing is stored. The table is worked out from `messages` each time, so old
 * links are there from the start, and an edit, a deletion or leaving a group
 * takes effect by itself.
 *
 * message_links() in functions.php decides what counts as a link; this file
 * decides which links are the same one, and what each of them is about.
 */
require_once __DIR__ . '/functions.php';

// ─── Identity ─────────────────────────────────────────────────────────────────
/** Anything hosted by Figma: the app itself, or a site published from it. */
function link_is_figma(string $url): bool {
    $host = rtrim(strtolower((string)parse_url($url, PHP_URL_HOST)), '.');
    return preg_match('/(^|\.)figma\.(com|site)$/', $host) === 1;
}

/**
 * What makes two addresses the same link.
 *
 * Only the parts that never change what opens are ignored: http against https,
 * a leading www., a trailing slash, and tracking parameters. Every other
 * parameter and the fragment count.
 *
 * A Figma address also carries a few that differ each time the same screen is
 * copied — `t` is new on every share — along with the file's name, which
 * changes when it is renamed. The file key, the node, the page, the prototype's
 * starting point and its display options are what tell two screens apart, and
 * all of them are kept.
 */
function link_key(string $url): string {
    $p = parse_url($url);
    if (!$p || empty($p['host'])) return $url;

    $host  = preg_replace('/^www\./', '', rtrim(strtolower($p['host']), '.'));
    $path  = rtrim($p['path'] ?? '', '/');
    $figma = preg_match('/(^|\.)figma\.com$/', $host) === 1;

    if ($figma) {
        // /design/KEY/Any-name → /design/KEY. /file/ is the old name of /design/.
        $path = preg_replace(
            '~^(/(?:file|design|proto|board|slides|deck|make|buzz)/[A-Za-z0-9]+(?:/branch/[A-Za-z0-9]+)?)/[^/]*~',
            '$1', $path
        );
        $path = preg_replace('~^/file/~', '/design/', $path);
    }

    $params = [];
    foreach (explode('&', $p['query'] ?? '') as $pair) {
        if ($pair === '') continue;
        [$name, $value] = explode('=', $pair, 2) + [1 => ''];
        $name = strtolower(rawurldecode($name));

        if (str_starts_with($name, 'utm_') || $name === 'fbclid' || $name === 'gclid') continue;
        if ($figma) {
            if (in_array($name, ['t', 'p', 'fuid', 'viewport', 'type'], true)) continue;
            // Dev Mode is a view of its own; the other modes are the default.
            if (in_array($name, ['m', 'mode'], true)) {
                if ($value !== 'dev') continue;
                $name = 'm';
            }
            // 1:2, 1%3A2 and 1-2 are the same node.
            $pair = $name . '=' . str_replace(':', '-', rawurldecode($value));
        }
        $params[] = $pair;
    }
    if ($figma) sort($params);

    return (isset($p['user']) ? $p['user'] . '@' : '')
         . $host
         . (isset($p['port']) && !in_array($p['port'], [80, 443], true) ? ':' . $p['port'] : '')
         . $path
         . ($params ? '?' . implode('&', $params) : '')
         . (isset($p['fragment']) && $p['fragment'] !== '' ? '#' . $p['fragment'] : '');
}

// ─── What a link is about ─────────────────────────────────────────────────────
/** Words that say a link was sent, but nothing about what it is. */
const LINK_FILLER = [
    'a', 'above', 'all', 'also', 'an', 'and', 'are', 'at', 'attached', 'below', 'can', 'check', 'click', 'dear',
    'done', 'fig', 'figma', 'find', 'for', 'from', 'fyi', 'good', 'got', 'great', 'guys', 'have', 'hello', 'here',
    'heres', 'hey', 'hi', 'in', 'is', 'it', 'its', 'ji', 'just', 'kindly', 'link', 'links', 'look', 'maam', 'me',
    'my', 'nice', 'no', 'noted', 'now', 'of', 'ok', 'okay', 'on', 'once', 'open', 'our', 'please', 'pls', 'plz',
    'received', 're', 'see', 'share', 'shared', 'sharing', 'sir', 'sure', 'team', 'thank', 'thanks', 'that', 'the',
    'these', 'this', 'to', 'url', 'urls', 'view', 'we', 'welcome', 'with', 'yes', 'you', 'your',
];

/** How much a piece of text says: its distinct words, filler aside. 0 = nothing. */
function link_text_score(string $text): int {
    $text  = str_replace(["'", '’'], '', mb_strtolower($text));
    $words = preg_split('/[^\p{L}\p{N}\p{M}]+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];

    $words = array_filter($words, static fn(string $w): bool =>
        mb_strlen($w) > 1 && preg_match('/\p{L}/u', $w) && !in_array($w, LINK_FILLER, true));

    // Past eight words more length is not more information; the earlier of two
    // such texts is kept.
    return min(8, count(array_unique($words)));
}

/** A line with its addresses, and the punctuation left around them, taken out. */
function link_strip_urls(string $line): string {
    $line = preg_replace(LINK_PATTERN, ' ', $line) ?? $line;
    $line = str_replace(['()', '( )', '[]', '[ ]'], ' ', $line);
    $line = preg_replace('/[\s\x{00A0}\x{200B}-\x{200D}\x{FEFF}]+/u', ' ', $line) ?? $line;
    return trim(preg_replace('/^[\s\-–—:|•*,;>()\[\]]+|[\s\-–—:|•*,;<(\[]+$/u', '', $line) ?? $line);
}

/**
 * A message as plain lines. In a rich message a named anchor becomes its name
 * followed by its address, which is how somebody typing it would have put it.
 *
 * @return string[]
 */
function link_lines(string $message, string $format): array {
    if ($format === 'html') {
        $message = preg_replace_callback(
            '~<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)</a>~is',
            static function (array $m): string {
                $label = trim(strip_tags($m[2]));
                // A label that is itself an address, shortened or not, says nothing.
                if (preg_match('~^(https?://|www\.)|^\S+\.\S+/\S*$~i', $label)) $label = '';
                return ' ' . $label . ' ' . $m[1] . ' ';
            },
            $message
        ) ?? $message;
        $message = preg_replace('#<(br|hr|/p|/div|/tr|/li|/ul|/ol|/blockquote|/h[1-6])[^>]*>#i', "\n", $message) ?? $message;
        $message = preg_replace('#</t[dh]>#i', ' ', $message) ?? $message;
        $message = html_entity_decode(strip_tags($message), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }

    return array_values(array_filter(
        preg_split('/\R/u', $message) ?: [$message],
        static fn(string $line): bool => trim($line) !== ''
    ));
}

/** A whole message as one line of words, addresses removed. */
function link_message_text(array $msg): string {
    $lines = link_lines((string)($msg['message'] ?? ''), (string)($msg['format'] ?? 'plain'));
    return implode(' ', array_filter(array_map('link_strip_urls', $lines), 'strlen'));
}

/**
 * The words in a message that belong to one of its links.
 *
 * With one link that is the whole message. With several it is the label next to
 * this one: on its own line, otherwise the nearest line above — or below, in a
 * message that starts with an address and so puts its labels underneath.
 */
function link_own_text(array $msg, string $key): string {
    $lines = [];
    $all   = [];
    foreach (link_lines((string)$msg['message'], (string)($msg['format'] ?? 'plain')) as $raw) {
        $keys    = array_map('link_key', message_links($raw));
        $all     = array_merge($all, $keys);
        $lines[] = ['raw' => $raw, 'text' => link_strip_urls($raw), 'keys' => $keys];
    }

    $whole = link_message_text($msg);
    if (count(array_unique($all)) < 2) return $whole;

    $at = null;
    foreach ($lines as $i => $line) {
        if (in_array($key, $line['keys'], true)) { $at = $i; break; }
    }
    if ($at === null) return $whole;

    // Several on one line: "Home: <url> Login: <url>".
    if (count($lines[$at]['keys']) > 1) {
        $before = preg_split(LINK_PATTERN, $lines[$at]['raw']) ?: [];
        $nth    = array_search($key, $lines[$at]['keys'], true);
        $label  = link_strip_urls($before[$nth] ?? '');
        if (link_text_score($label)) return $label;
    }
    if (link_text_score($lines[$at]['text'])) return $lines[$at]['text'];

    $below = $lines[0]['keys'] && !link_text_score($lines[0]['text']);
    $step  = $below ? 1 : -1;
    for ($i = $at + $step; isset($lines[$i]); $i += $step) {
        $labelled = link_text_score($lines[$i]['text']) > 0;
        if ($lines[$i]['keys']) {
            // Somebody else's label, or a run of bare addresses to look past.
            if ($labelled || $below) break;
            continue;
        }
        if ($labelled) return $lines[$i]['text'];
    }

    return $whole;
}

/** Are two messages in the same conversation? */
function link_same_chat(array $a, array $b): bool {
    $group = (int)($a['group_id'] ?? 0);
    if ($group > 0 || (int)($b['group_id'] ?? 0) > 0) return $group === (int)($b['group_id'] ?? 0);

    $pairA = [(int)$a['sender_id'], (int)$a['receiver_id']];
    $pairB = [(int)$b['sender_id'], (int)$b['receiver_id']];
    sort($pairA);
    sort($pairB);
    return $pairA === $pairB;
}

function link_shorten(string $text): string {
    $text = uni_plain($text);
    if (mb_strlen($text) <= LINK_CONTEXT_LEN) return $text;
    $cut = mb_substr($text, 0, LINK_CONTEXT_LEN - 1);
    return rtrim(preg_replace('/\s+\S*$/u', '', $cut) ?? $cut) . '…';
}

// ─── The table ────────────────────────────────────────────────────────────────
/**
 * Every link $uid can see, each once, newest first.
 *
 * Readable means what the chat itself will open: groups they belong to, and
 * direct chats with an approved account. The WHERE clause decides that, so
 * nothing from anywhere else is ever loaded — not for a row, and not for the
 * description of one.
 */
function shared_links(int $uid): array {
    $hasGroups = messages_have('group_id');
    $alive     = messages_have('deleted_at') ? 'AND m.deleted_at IS NULL' : '';
    $approved  = "(SELECT id FROM users WHERE status = 'approved')";

    $direct = "((m.sender_id = ? AND m.receiver_id IN $approved) OR (m.receiver_id = ? AND m.sender_id IN $approved))";
    $scope  = $hasGroups
        ? "((m.group_id IS NULL AND $direct) OR m.group_id IN (SELECT group_id FROM group_members WHERE user_id = ?))"
        : $direct;
    $args   = $hasGroups ? [$uid, $uid, $uid] : [$uid, $uid];

    $columns = 'm.id, m.sender_id, m.receiver_id, m.message, m.format, m.created_at, '
             . ($hasGroups ? 'm.group_id, ' : 'NULL AS group_id, ') . reply_to_column();

    $rows = fetch_all(
        "SELECT $columns, u.full_name, u.username
           FROM messages m
           JOIN users u ON u.id = m.sender_id
          WHERE $scope $alive
            AND m.type <> 'call'
            AND (m.message LIKE '%http%' OR m.message LIKE '%www.%')
          ORDER BY m.id ASC",
        $args
    );

    // ── Replies, in both directions ───────────────────────────────────────
    $parents = [];   // id      => the message a share answers
    $replies = [];   // share id => the messages answering it
    if ($rows && messages_have('reply_to')) {
        $ids = array_filter(array_map('intval', array_column($rows, 'reply_to')));
        foreach (array_chunk($ids, 500) as $chunk) {
            $in = implode(',', $chunk);
            foreach (fetch_all("SELECT $columns FROM messages m WHERE m.id IN ($in) AND $scope $alive AND m.type <> 'call'", $args) as $r) {
                $parents[(int)$r['id']] = $r;
            }
        }
        foreach (array_chunk(array_map('intval', array_column($rows, 'id')), 500) as $chunk) {
            $in = implode(',', $chunk);
            foreach (fetch_all("SELECT $columns FROM messages m WHERE m.reply_to IN ($in) AND $scope $alive AND m.type <> 'call' ORDER BY m.id ASC", $args) as $r) {
                $replies[(int)$r['reply_to']][] = $r;
            }
        }
    }

    // ── One row per link ──────────────────────────────────────────────────
    // Oldest first, so the first share of a link is the one that names its date
    // and sender; later shares can only improve its description.
    $links = [];
    foreach ($rows as $row) {
        foreach (message_links($row['message'], (string)($row['format'] ?? 'plain')) as $url) {
            $key = link_key($url);
            $links[$key] ??= ['url' => $url, 'row' => $row, 'text' => '', 'rank' => [0, 0]];

            // The message's own words come first, then the one it answers, then
            // an answer to it. Within each kind, whichever says the most.
            $options = [[3, '', link_own_text($row, $key)]];

            $parent = $parents[(int)($row['reply_to'] ?? 0)] ?? null;
            if ($parent && link_same_chat($row, $parent)) {
                $options[] = [2, 'In reply to: ', link_message_text($parent)];
            }
            foreach ($replies[(int)$row['id']] ?? [] as $reply) {
                if (link_same_chat($row, $reply)) $options[] = [1, 'Reply: ', link_message_text($reply)];
            }

            foreach ($options as [$kind, $prefix, $text]) {
                $score = link_text_score($text);
                if ($score > 0 && [$kind, $score] > $links[$key]['rank']) {
                    $links[$key]['rank'] = [$kind, $score];
                    $links[$key]['text'] = $prefix . $text;
                }
            }
        }
    }

    // ── Where each one was shared ─────────────────────────────────────────
    $groupNames = $hasGroups ? array_column(get_user_groups($uid), 'name', 'id') : [];
    $peerNames  = [];
    foreach (fetch_all('SELECT id, full_name, username FROM users') as $u) {
        $peerNames[(int)$u['id']] = (string)($u['full_name'] ?: $u['username']);
    }

    $out = [];
    foreach ($links as $link) {
        $row  = $link['row'];
        $gid  = (int)($row['group_id'] ?? 0);
        $peer = (int)$row['sender_id'] === $uid ? (int)$row['receiver_id'] : (int)$row['sender_id'];
        $ts   = (int)strtotime($row['created_at']);

        $out[] = ($gid > 0 ? ['group_id' => $gid] : ['user_id' => $peer]) + [
            'id'      => (int)$row['id'],
            'url'     => $link['url'],
            'type'    => link_is_figma($link['url']) ? 'Figma' : 'Other',
            'from'    => (string)($row['full_name'] ?: $row['username']),
            'date'    => date('d M Y', $ts),
            'time'    => date('h:i A', $ts),
            'content' => link_shorten($link['text']),
            'where'   => $gid > 0 ? (string)($groupNames[$gid] ?? '') : ($peerNames[$peer] ?? ''),
        ];
    }

    // Message ids rise with time, so this is newest first.
    usort($out, static fn(array $a, array $b): int => $b['id'] <=> $a['id']);
    return $out;
}
