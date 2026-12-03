<?php
/**
 * Univo faces: sixteen emoji of our own.
 *
 * Each one travels as a single character from Unicode's private range, so it is
 * stored, searched, quoted and cut exactly like any other emoji. The page draws
 * the picture (assets/js/emoji.js, assets/emoji/uni.webp). Where no picture can
 * be drawn, such as a phone's lock screen, uni_plain() puts the nearest
 * everyday emoji in its place.
 *
 * The order is the order in uni.webp: four across, four down. Add to the end
 * only, because the characters are already in people's messages.
 */

/** name, the everyday emoji nearest to it, and words to search by. */
const UNI_FACES = [
    ['Smile',     '🙂', 'smile happy hello'],
    ['Laugh',     '😄', 'laugh happy joy'],
    ['Tears of joy', '😂', 'laugh lol funny tears'],
    ['Wink',      '😉', 'wink joke'],
    ['Love it',   '😍', 'love heart eyes'],
    ['Wow',       '😮', 'wow surprised oh'],
    ['Thinking',  '🤔', 'think hmm wonder'],
    ['Worried',   '😟', 'worried nervous unsure'],
    ['Sad',       '😢', 'sad cry sorry'],
    ['Sleepy',    '😪', 'sleepy tired calm yawn'],
    ['Wave',      '👋', 'wave hello hi bye'],
    ['Thumbs up', '👍', 'thumbs up yes good ok'],
    ['Clap',      '👏', 'clap well done bravo'],
    ['Thank you', '🙏', 'thank you please pray'],
    ['Hooray',    '🙌', 'hooray celebrate yay cheer'],
    ['Done',      '✅', 'done check tick complete'],
];
const UNI_FIRST = 0xEA01;

/** The character that stands for face number $i. */
function uni_char(int $i): string {
    return mb_chr(UNI_FIRST + $i, 'UTF-8');
}

/** Every face's character. */
function uni_chars(): array {
    return array_map('uni_char', array_keys(UNI_FACES));
}

/** The same text with each face as an everyday emoji. */
function uni_plain(string $text): string {
    static $map = null;
    $map ??= array_combine(uni_chars(), array_column(UNI_FACES, 1));
    return strtr($text, $map);
}

/** For the page: [{c, name, plain, words}], in picture order. */
function uni_faces(): array {
    $out = [];
    foreach (UNI_FACES as $i => [$name, $plain, $words]) {
        $out[] = ['c' => uni_char($i), 'name' => $name, 'plain' => $plain, 'words' => $words];
    }
    return $out;
}
