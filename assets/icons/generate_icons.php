<?php
/**
 * Makes every icon: the logo and the installed app's from app-icon.webp, the
 * notification badge from logo.png (the character on a transparent background).
 * After replacing either, run this once, and raise the ?v= in manifest.json and
 * CACHE_NAME in sw.js so that devices fetch the new ones:
 *   php -d extension=gd assets/icons/generate_icons.php
 * XAMPP includes the GD extension; the -d turns it on for this one command.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$face = imagecreatefrompng(__DIR__ . '/logo.png');
imagepalettetotruecolor($face);
$app = imagecreatefromwebp(__DIR__ . '/app-icon.webp');

/** The character alone. Android's status bar keeps only its outline. */
function badge(GdImage $face, string $name, int $size): void {
    $img = canvas($size);
    imagecopyresampled($img, $face, 0, 0, 0, 0, $size, $size, imagesx($face), imagesy($face));
    save($img, $name, $size);
}

/**
 * The app icon. app-icon.webp fills the whole square, so there is room to cut.
 *
 * @param float $part   How much of the square to keep, from the middle.
 * @param bool  $round  Round the corners here. Phones that round them
 *                      themselves need the whole square.
 */
function app_icon(GdImage $app, string $name, int $size, float $part, bool $round): void {
    $img  = canvas($size);
    $side = (int)round(imagesx($app) * $part);
    $at   = intdiv(imagesx($app) - $side, 2);
    imagecopyresampled($img, $app, 0, 0, $at, $at, $size, $size, $side, $side);

    if ($round) {
        $half = $size / 2;
        $r    = $size * 0.25;
        for ($y = 0; $y < $size; $y++) {
            for ($x = 0; $x < $size; $x++) {
                $dx = max(0, abs($x + .5 - $half) - ($half - $r));
                $dy = max(0, abs($y + .5 - $half) - ($half - $r));
                $in = max(0.0, min(1.0, $r - hypot($dx, $dy) + .5));
                if ($in < 1) imagesetpixel($img, $x, $y, (imagecolorat($img, $x, $y) & 0xFFFFFF) | ((int)round(127 * (1 - $in)) << 24));
            }
        }
    }
    save($img, $name, $size);
}

function canvas(int $size): GdImage {
    $img = imagecreatetruecolor($size, $size);
    imagealphablending($img, false);
    imagesavealpha($img, true);
    imagefill($img, 0, 0, imagecolorallocatealpha($img, 255, 255, 255, 127));
    return $img;
}

function save(GdImage $img, string $name, int $size): void {
    imagepng($img, __DIR__ . '/' . $name, 9);
    echo $name, ' ', $size, "px
";
}

app_icon($app, 'logo-64.png',            64, .88, true);   // browser tab
app_icon($app, 'logo-192.png',          192, .88, true);   // inside the app
app_icon($app, 'icon-192.png',          192, .88, true);   // installed app, notifications
app_icon($app, 'icon-512.png',          512, .88, true);
app_icon($app, 'icon-180.png',          180, .88, false);  // iPhone and iPad home screen
app_icon($app, 'icon-maskable-512.png', 512, 1.0, false);  // Android, which cuts its own shape

badge($face, 'badge-96.png', 96);                          // notifications, Android's status bar
