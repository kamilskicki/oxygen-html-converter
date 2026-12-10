<?php
/**
 * Plugin Name: HTML Importer for Oxygen
 * Description: Compile foreign HTML, CSS, and Tailwind pages in your browser into Oxygen 6.2 dialect and import them natively through Oxygen Builder.
 * Version: 1.0.0-beta.1
 * Author: Kamil Skicki
 * Author URI: https://kamilskicki.com
 * License: GPL v2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: oxygen-html-converter
 * Domain Path: /languages
 * Requires at least: 6.9
 * Requires PHP: 8.2
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

define('OXY_HTML_CONVERTER_VERSION', '1.0.0-beta.1');
define('OXY_HTML_CONVERTER_PATH', plugin_dir_path(__FILE__));
define('OXY_HTML_CONVERTER_URL', plugin_dir_url(__FILE__));

spl_autoload_register(static function (string $class): void {
    $prefix = 'OxyHtmlConverter\\';
    $baseDir = OXY_HTML_CONVERTER_PATH . 'src/';

    $len = strlen($prefix);
    if (strncmp($prefix, $class, $len) !== 0) {
        return;
    }

    $relativeClass = substr($class, $len);
    $file = $baseDir . str_replace('\\', '/', $relativeClass) . '.php';

    if (file_exists($file)) {
        require $file;
    }
});

add_action('init', static function (): void {
    load_plugin_textdomain(
        'oxygen-html-converter',
        false,
        dirname(plugin_basename(__FILE__)) . '/languages'
    );
});

add_action('plugins_loaded', static function (): void {
    \OxyHtmlConverter\Plugin::getInstance();
});

if (function_exists('register_activation_hook')) {
    register_activation_hook(__FILE__, static function (): void {
        \OxyHtmlConverter\Css\PageCssIndex::rebuildFromWordPress();
    });
}
