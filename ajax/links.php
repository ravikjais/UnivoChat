<?php
/**
 * The Shared Links table: every link in every conversation the asker can read.
 *
 * The whole list comes back at once and the client searches and sorts it, so
 * both are instant. While the table is open it asks again every few seconds;
 * an unchanged list is answered with a 304 (see send_json()).
 */
require_once __DIR__ . '/../includes/api.php';
require_once __DIR__ . '/../includes/links.php';
require_approved();

json_response(['links' => shared_links(current_uid())]);
