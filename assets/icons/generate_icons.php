<?php
/**
 * Makes every icon from logo.png (the character, on a transparent background).
 * After replacing logo.png, run this once:
 *   php -d extension=gd assets/icons/generate_icons.php
 * XAMPP includes the GD extension; the -d turns it on for this one command.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$logo = imagecreatefrompng(__DIR__ . '/logo.png');
imagepalettetotruecolor($logo);

/**
 * @param float $fill  How much of the square the character takes.
 * @param bool  $tile  Draw a pale tile behind it, for places that would
 *                     otherwise show black or cut the corners off.
 */
function icon(GdImage $logo, string $name, int $size, float $fill, bool $tile): void {
    $img = imagecreatetruecolor($size, $size);
    imagealphablending($img, false);
    imagesavealpha($img, true);
    imagefill($img, 0, 0, imagecolorallocatealpha($img, 255, 255, 255, 127));

    if ($tile) {
        for ($y = 0; $y < $size; $y++) {
            $t = $y / max(1, $size - 1);
            $c = imagecolorallocate($img, (int)round(255 - 26 * $t), (int)round(255 - 21 * $t), (int)round(255 - 12 * $t));
            imageline($img, 0, $y, $size, $y, $c);
        }
        imagealphablending($img, true);
    }

    $side = (int)round($size * $fill);
    $at   = intdiv($size - $side, 2);
    imagecopyresampled($img, $logo, $at, $at, 0, 0, $side, $side, imagesx($logo), imagesy($logo));
    imagepng($img, __DIR__ . '/' . $name, 9);
    echo $name, ' ', $size, "px\n";
}

icon($logo, 'logo-64.png',           64, 1.00, false);  // browser tab
icon($logo, 'logo-192.png',         192, 1.00, false);  // inside the app
icon($logo, 'icon-192.png',         192, 1.00, false);  // installed app, notifications
icon($logo, 'icon-512.png',         512, 1.00, false);
icon($logo, 'icon-180.png',         180, 0.82, true);   // iPhone and iPad home screen
icon($logo, 'icon-maskable-512.png', 512, 0.66, true);  // Android, which cuts its own shape
