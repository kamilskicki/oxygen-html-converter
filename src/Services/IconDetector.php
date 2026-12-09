<?php

namespace OxyHtmlConverter\Services;

use OxyHtmlConverter\ElementTypes;

/**
 * Service to detect and create Oxygen elements for icon libraries
 */
class IconDetector
{
    /**
     * Detect icon libraries used in the document
     */
    public function detectIconLibraries(\DOMDocument $doc): array
    {
        $detectedIconLibraries = [];
        $xpath = new \DOMXPath($doc);

        // Check for Lucide icons
        if ($xpath->query('//*[@data-lucide]')->length > 0) {
            $detectedIconLibraries['lucide'] = [
                'name' => 'Lucide Icons',
                'cdn' => 'https://unpkg.com/lucide@latest',
                'init' => 'lucide.createIcons();',
                'assetType' => 'icon',
                'license' => 'Lucide is ISC licensed; verify bundled/runtime version before redistribution.',
                'cachePolicy' => 'External JS icon runtime is not downloaded by Core conversion.',
            ];
        }

        // Check for Feather icons
        if ($xpath->query('//*[@data-feather]')->length > 0) {
            $detectedIconLibraries['feather'] = [
                'name' => 'Feather Icons',
                'cdn' => 'https://unpkg.com/feather-icons',
                'init' => 'feather.replace();',
                'assetType' => 'icon',
                'license' => 'Feather is MIT licensed; verify bundled/runtime version before redistribution.',
                'cachePolicy' => 'External JS icon runtime is not downloaded by Core conversion.',
            ];
        }

        // Check for Font Awesome
        $faElements = $xpath->query('//*[contains(concat(" ", normalize-space(@class)), " fa-") or contains(concat(" ", normalize-space(@class), " "), " fas ") or contains(concat(" ", normalize-space(@class), " "), " far ") or contains(concat(" ", normalize-space(@class), " "), " fab ")]');
        if ($faElements->length > 0) {
            $detectedIconLibraries['fontawesome'] = [
                'name' => 'Font Awesome',
                'cdn' => 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
                'type' => 'css',
                'assetType' => 'icon',
                'license' => 'Font Awesome licensing varies by style; verify allowed webfont usage.',
                'cachePolicy' => 'External icon CSS is not downloaded by Core conversion.',
            ];
        }

        // Check for Bootstrap Icons
        $biElements = $xpath->query('//*[contains(concat(" ", normalize-space(@class)), " bi-")]');
        if ($biElements->length > 0) {
            $detectedIconLibraries['bootstrap-icons'] = [
                'name' => 'Bootstrap Icons',
                'cdn' => 'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css',
                'type' => 'css',
                'assetType' => 'icon',
                'license' => 'Bootstrap Icons is MIT licensed; verify bundled/runtime version before redistribution.',
                'cachePolicy' => 'External icon CSS is not downloaded by Core conversion.',
            ];
        }

        // Check for Material Icons
        $materialElements = $xpath->query('//*[contains(concat(" ", normalize-space(@class), " "), " material-icons ") or contains(concat(" ", normalize-space(@class)), " material-icons-")]');
        if ($materialElements->length > 0) {
            $detectedIconLibraries['material-icons'] = [
                'name' => 'Material Icons',
                'cdn' => 'https://fonts.googleapis.com/icon?family=Material+Icons',
                'type' => 'css',
                'assetType' => 'icon',
                'license' => 'Material Icons uses Google font/icon terms; verify caching and redistribution policy.',
                'cachePolicy' => 'External Google icon CSS is not downloaded by Core conversion.',
            ];
        }

        return $detectedIconLibraries;
    }

    /**
     * Create HtmlCode elements for detected icon libraries
     *
     * @param array $detectedIconLibraries
     * @param callable $idGenerator Callback to generate unique node IDs
     * @return array
     */
    public function createIconLibraryElements(array $detectedIconLibraries, callable $idGenerator): array
    {
        $elements = [];

        foreach ($detectedIconLibraries as $key => $library) {
            $type = $library['type'] ?? 'js';

            if ($type === 'css') {
                // CSS library - create link tag
                $html = '<link rel="stylesheet" href="' . htmlspecialchars($library['cdn']) . '">';
            } else {
                // JS library - create script tag with initialization
                $html = '<script src="' . htmlspecialchars($library['cdn']) . '"></script>';
                if (!empty($library['init'])) {
                    $html .= "\n<script>document.addEventListener('DOMContentLoaded', function() { " . $library['init'] . " });</script>";
                }
            }

            $elements[] = [
                'id' => $idGenerator(),
                'data' => [
                    'type' => ElementTypes::HTML_CODE,
                    'properties' => [
                        'content' => [
                            'content' => [
                                'html_code' => "<!-- {$library['name']} -->\n" . $html,
                            ],
                        ],
                    ],
                ],
                'children' => [],
                '_libraryKey' => $key,
            ];
        }

        return $elements;
    }
}
