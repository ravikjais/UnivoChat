<?php
/**
 * A one-sheet .xlsx file, written without the zip extension (XAMPP ships with
 * it off, and not every shared host has it on).
 *
 * An .xlsx is a zip of a few XML parts. Text goes in as inline strings, which a
 * spreadsheet never treats as a formula, whatever it starts with.
 */

/** Text as XML, without the control characters XML cannot carry. */
function xlsx_text(string $s): string {
    $s = (string)preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $s);
    return htmlspecialchars($s, ENT_QUOTES | ENT_XML1 | ENT_SUBSTITUTE, 'UTF-8');
}

/** 0 → A, 25 → Z, 26 → AA */
function xlsx_column(int $i): string {
    $name = '';
    for ($i++; $i > 0; $i = intdiv($i - 1, 26)) {
        $name = chr(65 + ($i - 1) % 26) . $name;
    }
    return $name;
}

/**
 * @param string   $sheet   Sheet name
 * @param string[] $headers
 * @param int[]    $widths  Column widths, in characters
 * @param array[]  $rows    Strings; a YYYY-MM-DD value becomes a real date
 */
function xlsx_build(string $sheet, array $headers, array $widths, array $rows): string {
    $sheet = mb_substr(str_replace(['\\', '/', '?', '*', '[', ']', ':', "'"], ' ', $sheet), 0, 31) ?: 'Sheet1';
    $last  = xlsx_column(count($headers) - 1);

    $cols = '';
    foreach ($widths as $i => $w) {
        $cols .= sprintf('<col min="%d" max="%d" width="%d" customWidth="1"/>', $i + 1, $i + 1, $w);
    }

    $cell = static function (int $col, int $row, string $value, int $style) : string {
        $ref = xlsx_column($col) . $row;
        if ($value === '') return '<c r="' . $ref . '" s="' . $style . '"/>';
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            $serial = (int)(new DateTimeImmutable('1899-12-30', new DateTimeZone('UTC')))
                ->diff(new DateTimeImmutable($value, new DateTimeZone('UTC')))->days;
            return '<c r="' . $ref . '" s="3"><v>' . $serial . '</v></c>';
        }
        return '<c r="' . $ref . '" s="' . $style . '" t="inlineStr"><is><t xml:space="preserve">' . xlsx_text($value) . '</t></is></c>';
    };

    $data = '<row r="1" ht="22" customHeight="1">';
    foreach (array_values($headers) as $c => $h) $data .= $cell($c, 1, (string)$h, 1);
    $data .= '</row>';
    foreach (array_values($rows) as $r => $row) {
        $data .= '<row r="' . ($r + 2) . '">';
        foreach (array_values($row) as $c => $v) $data .= $cell($c, $r + 2, (string)$v, 2);
        $data .= '</row>';
    }

    $xml  = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n";
    $main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    $rel  = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    $type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    $edge = '<left style="thin"><color rgb="FFDCDFEA"/></left><right style="thin"><color rgb="FFDCDFEA"/></right>'
          . '<top style="thin"><color rgb="FFDCDFEA"/></top><bottom style="thin"><color rgb="FFDCDFEA"/></bottom>';

    return xlsx_zip([
        '[Content_Types].xml' => $xml . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="' . $type . '.sheet.main+xml"/>'
            . '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' . $type . '.worksheet+xml"/>'
            . '<Override PartName="/xl/styles.xml" ContentType="' . $type . '.styles+xml"/></Types>',
        '_rels/.rels' => $xml . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="' . $rel . '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        'xl/workbook.xml' => $xml . '<workbook ' . $main . ' xmlns:r="' . $rel . '"><sheets>'
            . '<sheet name="' . xlsx_text($sheet) . '" sheetId="1" r:id="rId1"/></sheets>'
            . '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">\''
            . xlsx_text($sheet) . '\'!$A$1:$' . $last . '$' . (count($rows) + 1) . '</definedName></definedNames></workbook>',
        'xl/_rels/workbook.xml.rels' => $xml . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="' . $rel . '/worksheet" Target="worksheets/sheet1.xml"/>'
            . '<Relationship Id="rId2" Type="' . $rel . '/styles" Target="styles.xml"/></Relationships>',
        'xl/styles.xml' => $xml . '<styleSheet ' . $main . '>'
            . '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\-mm\-dd"/></numFmts>'
            . '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
            . '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
            . '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
            . '<fill><patternFill patternType="solid"><fgColor rgb="FF2450DC"/></patternFill></fill></fills>'
            . '<borders count="2"><border/><border>' . $edge . '</border></borders>'
            . '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
            . '<cellXfs count="4"><xf/>'
            . '<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
            . '<xf borderId="1" applyBorder="1"/>'
            . '<xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left"/></xf>'
            . '</cellXfs></styleSheet>',
        'xl/worksheets/sheet1.xml' => $xml . '<worksheet ' . $main . '>'
            . '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
            . '<cols>' . $cols . '</cols><sheetData>' . $data . '</sheetData>'
            . '<autoFilter ref="A1:' . $last . (count($rows) + 1) . '"/></worksheet>',
    ]);
}

/** @param array<string, string> $files  name => contents */
function xlsx_zip(array $files): string {
    $body = $index = '';
    $now  = getdate();
    $time = ($now['hours'] << 11) | ($now['minutes'] << 5) | ($now['seconds'] >> 1);
    $date = (($now['year'] - 1980) << 9) | ($now['mon'] << 5) | $now['mday'];

    foreach ($files as $name => $data) {
        $packed = function_exists('gzdeflate') ? gzdeflate($data, 6) : false;
        $method = $packed === false ? 0 : 8;
        if ($packed === false) $packed = $data;

        $meta = pack('vvvvvVVVvv', 20, 0x0800, $method, $time, $date, crc32($data), strlen($packed), strlen($data), strlen($name), 0);
        $index .= "PK\x01\x02" . pack('v', 20) . $meta . pack('vvvVV', 0, 0, 0, 0, strlen($body)) . $name;
        $body  .= "PK\x03\x04" . $meta . $name . $packed;
    }

    return $body . $index . "PK\x05\x06" . pack('vvvvVVv', 0, 0, count($files), count($files), strlen($index), strlen($body), 0);
}
