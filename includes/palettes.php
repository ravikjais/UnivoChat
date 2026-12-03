<?php
/**
 * Colour palettes: one per person, kept in users.palette.
 *
 * The colours themselves are in assets/css/palettes.css, keyed by the same ids;
 * this is the list to choose from and the choice. An empty choice is the
 * default, Hydrangea, whose colours are theme.css's own.
 */

require_once __DIR__ . '/auth.php';

/** id => name, the colour a phone puts round the page, and the swatches to show. */
const PALETTES = [
    'hydrangea' => ['name' => 'Hydrangea',   'page' => '#E5EAF3', 'swatches' => ['#506AA0', '#96AFD8', '#C6D4EC', '#E5EAF3']],
    'arctic'    => ['name' => 'Arctic Dawn', 'page' => '#E1ECF7', 'swatches' => ['#1D3156', '#496894', '#A4B5D1', '#B0CBE6', '#FED6CE']],
    'cupcake'   => ['name' => 'Cupcake',     'page' => '#DDEFEF', 'swatches' => ['#0F7E9B', '#92D7EF', '#A2EAE0', '#E4E0DD', '#F9ACBB']],
    'candy'     => ['name' => 'Candy Sky',   'page' => '#EBE8F5', 'swatches' => ['#B4D8E7', '#ACBCD7', '#F1B1C2', '#D486B7', '#A37AB3']],
    'violet'    => ['name' => 'Violet Dusk', 'page' => '#EDE7F7', 'swatches' => ['#5843B3', '#6664D0', '#CC6ACB', '#E49BE6', '#FFD2E8']],
    'lagoon'    => ['name' => 'Lagoon',      'page' => '#DAEFF1', 'swatches' => ['#7BCAD4', '#ABDAE1', '#BADBDE', '#CFEDEC', '#E1F2F8', '#E2ECEB']],
    'lavender'  => ['name' => 'Lavender',    'page' => '#EAE9F7', 'swatches' => ['#899ED7', '#A5A4E0', '#C9D4F2', '#CFBAE1', '#EFCADB', '#F7E1E4']],
];
const PALETTE_DEFAULT = 'hydrangea';

/**
 * The signed-in person's palette. Null until setup/install.php has added the
 * column: the default is then shown and nothing offers to change it.
 */
function palette_current(): ?string {
    static $known = false, $palette = null;
    if ($known) return $palette;
    $known = true;

    if (!is_logged_in()) return $palette = PALETTE_DEFAULT;
    if (!fetch_one("SHOW COLUMNS FROM users LIKE 'palette'")) return $palette = null;

    $row    = fetch_one('SELECT palette FROM users WHERE id = ?', [current_uid()]);
    $chosen = (string)($row['palette'] ?? '');
    return $palette = isset(PALETTES[$chosen]) ? $chosen : PALETTE_DEFAULT;
}

/** For the <html> tag of every page somebody is signed in to. */
function palette_attr(): string {
    return ' data-palette="' . e(palette_current() ?? PALETTE_DEFAULT) . '"';
}

function palette_page_colour(): string {
    return PALETTES[palette_current() ?? PALETTE_DEFAULT]['page'];
}

/** The chooser, for the dashboard's window and the profile page. Empty when there is nowhere to save it. */
function palette_picker(): string {
    $current = palette_current();
    if ($current === null) return '';

    $tick = '<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7"/></svg>';
    $html = '<div class="palettes" role="radiogroup" aria-label="Color palette" data-palettes'
          . ' data-url="' . e(base_url('ajax/palette.php')) . '" data-token="' . e(csrf_token()) . '">';
    foreach (PALETTES as $id => $p) {
        $bars = '';
        foreach ($p['swatches'] as $colour) $bars .= '<i style="background:' . $colour . '"></i>';
        $html .= '<label class="palette">'
               . '<input type="radio" name="palette" value="' . $id . '" data-page="' . $p['page'] . '"' . ($id === $current ? ' checked' : '') . '>'
               . '<span class="palette-card"><span class="palette-bars" aria-hidden="true">' . $bars . '</span>'
               . '<span class="palette-name">' . e($p['name']) . '<span class="palette-tick">' . $tick . '</span></span></span></label>';
    }
    return $html . '</div><p class="palette-note" role="status" data-palette-note></p>';
}
