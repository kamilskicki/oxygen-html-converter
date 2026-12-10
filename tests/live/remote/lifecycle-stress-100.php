<?php

/**
 * Live 120-operation lifecycle & zero-orphan verification script for oxytest.lab.
 *
 * Run via WP-CLI while holding /root/ohc-live.lock with the CSS-C branch deployed:
 *   runuser -u www-data -- wp --path=/var/www/wordpress eval-file \
 *     /var/www/wordpress/wp-content/plugins/oxygen-html-converter/tests/live/remote/lifecycle-stress-100.php [seed] [ops]
 *
 * Every test page created is titled `zz-converter-test-c-*`.
 */

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\PlacementTransitionPlanner;
use OxyHtmlConverter\Import\StyleRegistryStore;

if (!defined('ABSPATH')) {
    fwrite(STDERR, "Must run inside WordPress (wp eval-file).\n");
    exit(1);
}

// Run as administrator (user 1) so capability checks and unfiltered_html match live admin imports.
wp_set_current_user(1);

$seed = isset($args[0]) && is_numeric($args[0]) ? (int) $args[0] : 20261210;
$opCount = isset($args[1]) && is_numeric($args[1]) ? max(100, (int) $args[1]) : 120;

$runtime = new OxygenRuntime();
if (!$runtime->isSupported()) {
    echo wp_json_encode(['ok' => false, 'error' => 'Oxygen runtime unsupported: ' . (string) $runtime->unsupportedReason()]) . "\n";
    exit(1);
}

$catalog = [
    'hero' => [
        'classes' => [
            'ohc-live-wrap' => 'display: flex; flex-direction: column; gap: 16px;',
            'ohc-live-btn' => 'padding: 12px 24px; border-radius: 8px; background-color: #1d4ed8; color: #ffffff;',
            'ohc-live-hero' => 'font-size: 42px; line-height: 1.1; animation-name: ohc-live-fade;',
        ],
        'keyframes' => [
            '@keyframes ohc-live-fade' => '@keyframes ohc-live-fade { from { opacity: 0; } to { opacity: 1; } }',
        ],
    ],
    'pricing' => [
        'classes' => [
            'ohc-live-wrap' => 'display: flex; flex-direction: column; gap: 16px;',
            'ohc-live-btn' => 'padding: 12px 24px; border-radius: 8px; background-color: #1d4ed8; color: #ffffff;',
            'ohc-live-card' => 'border: 1px solid #e5e7eb; padding: 24px; border-radius: 12px;',
            'ohc-live-price' => 'font-size: 36px; font-weight: 700; color: #111827;',
        ],
        'custom' => [
            '.ohc-live-card:hover .ohc-live-price' => 'color: #059669;',
        ],
    ],
    'faq' => [
        'classes' => [
            'ohc-live-wrap' => 'display: flex; flex-direction: column; gap: 16px;',
            'ohc-live-faq' => 'border-bottom: 1px solid #d1d5db; padding: 14px 0;',
            'ohc-live-q' => 'font-weight: 600; font-size: 18px;',
        ],
    ],
    'cta' => [
        'classes' => [
            'ohc-live-btn' => 'padding: 12px 24px; border-radius: 8px; background-color: #1d4ed8; color: #ffffff;',
            'ohc-live-cta' => 'background-color: #0f172a; color: #f8fafc; padding: 32px;',
        ],
    ],
    'footer' => [
        'classes' => [
            'ohc-live-foot' => 'padding: 20px; font-size: 14px; color: #6b7280;',
            'ohc-live-link' => 'text-decoration: underline; color: #374151;',
        ],
    ],
];

$buildPayload = static function (string $key, array $excludeClasses = []) use ($catalog): DialectPayload {
    $spec = $catalog[$key];
    $classes = [];
    $cssParts = [];
    foreach ($spec['classes'] as $name => $decl) {
        if (isset($excludeClasses[$name])) {
            continue;
        }
        $classes[] = $name;
        $cssParts[] = '.' . $name . ' { ' . $decl . ' }';
    }
    $joined = implode("\n", $cssParts);
    foreach ($spec['custom'] ?? [] as $sel => $decl) {
        $keep = false;
        foreach ($classes as $cn) {
            if (str_contains($sel, '.' . $cn)) {
                $keep = true;
                break;
            }
        }
        if ($keep) {
            $cssParts[] = $sel . ' { ' . $decl . ' }';
        }
    }
    foreach ($spec['keyframes'] ?? [] as $kfName => $kfRule) {
        $bare = trim(substr($kfName, strlen('@keyframes ')));
        if (str_contains($joined, $bare)) {
            $cssParts[] = $kfRule;
        }
    }

    return new DialectPayload(
        '<div class="' . implode(' ', $classes) . '">Live ' . $key . '</div>',
        implode("\n", $cssParts)
    );
};

$readSelectorsCss = static function (): string {
    $upload = wp_upload_dir();
    $path = rtrim((string) ($upload['basedir'] ?? ''), '/') . '/oxygen/css/selectors.css';
    return is_file($path) ? (string) file_get_contents($path) : '';
};

$stripIdsRecursive = static function (array $rec) use (&$stripIdsRecursive): array {
    unset($rec['id']);
    if (isset($rec['children']) && is_array($rec['children'])) {
        $rec['children'] = array_map(
            static fn (mixed $ch): mixed => is_array($ch) ? $stripIdsRecursive($ch) : $ch,
            $rec['children']
        );
    }
    return $rec;
};

$normalizeStore = static function (array $store) use ($stripIdsRecursive): string {
    $normSel = [];
    foreach ($store['selectors'] as $s) {
        $normSel[] = $stripIdsRecursive($s);
    }
    $normVar = [];
    foreach ($store['variables'] as $v) {
        unset($v['id']);
        $normVar[] = $v;
    }
    return (string) wp_json_encode([
        'selectors' => $normSel,
        'variables' => $normVar,
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
};

$extractTreeClassIds = static function (array $tree): array {
    $out = [];
    $walk = static function (array $node) use (&$walk, &$out): void {
        $cls = $node['data']['properties']['meta']['classes'] ?? null;
        if (is_array($cls)) {
            foreach ($cls as $c) {
                if (is_string($c) && $c !== '') {
                    $out[] = $c;
                }
            }
        }
        foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $ch) {
            if (is_array($ch)) {
                $walk($ch);
            }
        }
    };
    if (is_array($tree['root'] ?? null)) {
        $walk($tree['root']);
    }
    return $out;
};

// Ensure we start with a clean baseline + 2 human selectors.
$initialStore = $runtime->readDesignStore();
$humanSel1 = [
    'id' => 'human-live-c-1',
    'name' => 'site-c-human-header',
    'type' => 'class',
    'collection' => 'Site Design',
    'properties' => ['breakpoint_base' => ['typography' => ['color' => '#111111']]],
    'children' => [],
];
$humanSel2 = [
    'id' => 'human-live-c-2',
    'name' => 'ohc-c-human-brand',
    'type' => 'class',
    'collection' => 'Site Design',
    'properties' => ['breakpoint_base' => ['typography' => ['color' => '#222222']]],
    'children' => [],
];
$baseSelectors = array_merge($initialStore['selectors'], [$humanSel1, $humanSel2]);
$baseCollections = array_values(array_unique(array_merge($initialStore['selectorCollections'], ['Site Design'])));
$runtime->saveSelectors($baseSelectors, $baseCollections);
$runtime->regenerateCss(0);

$journal = new ImportJournal();
$service = new ImportService($runtime, null, $journal);

$rngState = $seed;
$randInt = static function (int $min, int $max) use (&$rngState): int {
    $rngState = (int) (($rngState * 1103515245 + 12345) & 0x7fffffff);
    return $min + ($rngState % ($max - $min + 1));
};

$catalogKeys = array_keys($catalog);
$modelPosts = [];
$allCreatedPostIds = [];
$humanEditedSelector = null;
$humanEditedName = null;
$skillSeq = 0;

$opCounts = [
    'import' => 0,
    'replace' => 0,
    'undo' => 0,
    'trash' => 0,
    'untrash' => 0,
    'delete' => 0,
    'revision_restore' => 0,
    'duplicate' => 0,
    'skill_build' => 0,
    'skill_cleanup' => 0,
    'manual_edit' => 0,
];

$tStart = microtime(true);

for ($step = 0; $step < $opCount; $step++) {
    $activePluginPosts = [];
    $trashedPluginPosts = [];
    $undoablePosts = [];
    $restorablePosts = [];
    $activeSkillPosts = [];

    foreach ($modelPosts as $pid => $meta) {
        if ($meta['kind'] === 'skill') {
            if ($meta['status'] === 'active') {
                $activeSkillPosts[] = $pid;
            }
            continue;
        }
        if ($meta['status'] === 'active') {
            $activePluginPosts[] = $pid;
            if ($meta['undoable']) {
                $undoablePosts[] = $pid;
            }
            if ($meta['revisions'] !== []) {
                $restorablePosts[] = $pid;
            }
        } elseif ($meta['status'] === 'trash') {
            $trashedPluginPosts[] = $pid;
        }
    }

    // Perform one human edit on a plugin-created selector (`ohc-live-foot`) to prove protection live.
    if ($step === 25 && $humanEditedSelector === null) {
        $live = $runtime->readDesignStore();
        foreach ($live['selectors'] as $idx => $s) {
            if (($s['name'] ?? '') === 'ohc-live-foot') {
                $live['selectors'][$idx]['properties']['breakpoint_base']['typography']['color'] = '#991b1b';
                $humanEditedSelector = $live['selectors'][$idx];
                $humanEditedName = 'ohc-live-foot';
                $runtime->saveSelectors($live['selectors'], $live['selectorCollections']);
                $runtime->regenerateCss(0);
                break;
            }
        }
    }

    $roll = $randInt(1, 100);
    if ($step < 5 || count($activePluginPosts) < 2) {
        $op = 'import';
    } elseif ($roll <= 22) {
        $op = 'import';
    } elseif ($roll <= 36 && $activePluginPosts !== []) {
        $op = 'replace';
    } elseif ($roll <= 45 && $undoablePosts !== []) {
        $op = 'undo';
    } elseif ($roll <= 55 && $activePluginPosts !== []) {
        $op = 'trash';
    } elseif ($roll <= 65 && $trashedPluginPosts !== []) {
        $op = 'untrash';
    } elseif ($roll <= 74 && ($activePluginPosts !== [] || $trashedPluginPosts !== [])) {
        $op = 'delete';
    } elseif ($roll <= 82 && $restorablePosts !== []) {
        $op = 'revision_restore';
    } elseif ($roll <= 88 && $activePluginPosts !== []) {
        $op = 'duplicate';
    } elseif ($roll <= 94 && $activePluginPosts !== []) {
        $op = 'manual_edit';
    } elseif ($roll <= 97 && count($activeSkillPosts) < 2) {
        $op = 'skill_build';
    } elseif ($activeSkillPosts !== []) {
        $op = 'skill_cleanup';
    } else {
        $op = 'import';
    }

    switch ($op) {
        case 'import': {
            $pageKey = $step === 4 ? 'footer' : $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
            $res = $service->import(
                $buildPayload($pageKey),
                ImportTarget::createDraft('zz-converter-test-c-' . $pageKey . '-' . $step, 'page'),
                ['prefix' => 'ohc-']
            );
            if (!$res->success || $res->postId === null) {
                echo wp_json_encode(['ok' => false, 'step' => $step, 'op' => $op, 'error' => $res->error]) . "\n";
                exit(1);
            }
            $pid = (int) $res->postId;
            $allCreatedPostIds[$pid] = true;
            $modelPosts[$pid] = [
                'status' => 'active',
                'kind' => 'plugin',
                'pages' => [$pageKey],
                'revisions' => [],
                'removedClasses' => [],
                'undoable' => true,
            ];
            $opCounts['import']++;
            break;
        }

        case 'replace': {
            $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
            $revId = wp_save_post_revision($pid);
            if (is_int($revId) && $revId > 0) {
                $modelPosts[$pid]['revisions'][] = [
                    'revId' => $revId,
                    'pages' => $modelPosts[$pid]['pages'],
                    'removedClasses' => $modelPosts[$pid]['removedClasses'],
                ];
            }
            $newKey = $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
            $res = $service->import(
                $buildPayload($newKey),
                ImportTarget::existingPost($pid),
                ['replace' => true, 'force_replace' => true, 'prefix' => 'ohc-']
            );
            if (!$res->success) {
                echo wp_json_encode(['ok' => false, 'step' => $step, 'op' => $op, 'error' => $res->error]) . "\n";
                exit(1);
            }
            if ($modelPosts[$pid]['undoable']) {
                $modelPosts[$pid]['pages'] = [$newKey];
                $modelPosts[$pid]['removedClasses'] = [];
            } else {
                $modelPosts[$pid]['pages'][] = $newKey;
            }
            $modelPosts[$pid]['undoable'] = true;
            $opCounts['replace']++;
            break;
        }

        case 'undo': {
            $pid = $undoablePosts[$randInt(0, count($undoablePosts) - 1)];
            $res = $service->undo($pid, ['force' => true]);
            if (!$res->success) {
                echo wp_json_encode(['ok' => false, 'step' => $step, 'op' => $op, 'error' => $res->error]) . "\n";
                exit(1);
            }
            if (count($modelPosts[$pid]['pages']) <= 1) {
                $modelPosts[$pid]['pages'] = [];
                $modelPosts[$pid]['removedClasses'] = [];
            } else {
                array_pop($modelPosts[$pid]['pages']);
            }
            $modelPosts[$pid]['undoable'] = false;
            $opCounts['undo']++;
            break;
        }

        case 'trash': {
            $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
            wp_trash_post($pid);
            $modelPosts[$pid]['status'] = 'trash';
            $opCounts['trash']++;
            break;
        }

        case 'untrash': {
            $pid = $trashedPluginPosts[$randInt(0, count($trashedPluginPosts) - 1)];
            wp_untrash_post($pid);
            $modelPosts[$pid]['status'] = 'active';
            $opCounts['untrash']++;
            break;
        }

        case 'delete': {
            $candidates = array_merge($activePluginPosts, $trashedPluginPosts);
            $pid = $candidates[$randInt(0, count($candidates) - 1)];
            wp_delete_post($pid, true);
            unset($modelPosts[$pid], $allCreatedPostIds[$pid]);
            $opCounts['delete']++;
            break;
        }

        case 'revision_restore': {
            $pid = $restorablePosts[$randInt(0, count($restorablePosts) - 1)];
            $revs = $modelPosts[$pid]['revisions'];
            $chosen = $revs[$randInt(0, count($revs) - 1)];
            wp_restore_post_revision($chosen['revId']);
            $modelPosts[$pid]['pages'] = $chosen['pages'];
            $modelPosts[$pid]['removedClasses'] = $chosen['removedClasses'];
            $modelPosts[$pid]['undoable'] = false;
            $opCounts['revision_restore']++;
            break;
        }

        case 'duplicate': {
            $srcId = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
            $dupId = (int) wp_insert_post([
                'post_type' => 'page',
                'post_status' => 'draft',
                'post_title' => 'zz-converter-test-c-dup-' . $step,
                'post_content' => '',
            ]);
            $allCreatedPostIds[$dupId] = true;
            $srcMeta = get_post_meta($srcId, '_oxygen_data', true);
            if ($srcMeta !== '' && $srcMeta !== false) {
                update_post_meta($dupId, '_oxygen_data', is_string($srcMeta) ? wp_slash($srcMeta) : $srcMeta);
            }
            $modelPosts[$dupId] = [
                'status' => 'active',
                'kind' => 'plugin',
                'pages' => $modelPosts[$srcId]['pages'],
                'revisions' => [],
                'removedClasses' => $modelPosts[$srcId]['removedClasses'],
                'undoable' => false,
            ];
            $opCounts['duplicate']++;
            break;
        }

        case 'manual_edit': {
            $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
            $tree = $runtime->readTree($pid);
            if (is_array($tree) && !empty($tree['root']['children'])) {
                $revId = wp_save_post_revision($pid);
                if (is_int($revId) && $revId > 0) {
                    $modelPosts[$pid]['revisions'][] = [
                        'revId' => $revId,
                        'pages' => $modelPosts[$pid]['pages'],
                        'removedClasses' => $modelPosts[$pid]['removedClasses'],
                    ];
                }
                $classes = $tree['root']['children'][0]['data']['properties']['meta']['classes'] ?? [];
                if (is_array($classes) && $classes !== []) {
                    $live = $runtime->readDesignStore();
                    $selById = [];
                    foreach ($live['selectors'] as $s) {
                        $selById[$s['id']] = $s['name'];
                    }
                    $removedId = array_pop($classes);
                    if (is_string($removedId) && isset($selById[$removedId]) && $selById[$removedId] !== 'site-c-human-header') {
                        $modelPosts[$pid]['removedClasses'][] = $selById[$removedId];
                    }
                    if ($randInt(0, 1) === 1 && !in_array('human-live-c-1', $classes, true)) {
                        $classes[] = 'human-live-c-1';
                    }
                    $tree['root']['children'][0]['data']['properties']['meta']['classes'] = array_values($classes);
                    $treeJson = (string) wp_json_encode($tree);
                    \Breakdance\Data\save_document($treeJson, '', '', '', '', '', '', '', '', $pid);
                    $opCounts['manual_edit']++;
                }
            }
            break;
        }

        case 'skill_build': {
            $skillSeq++;
            $pfx = 'skc' . $skillSeq . '-';
            $col = 'skc' . $skillSeq;
            $spid = (int) wp_insert_post([
                'post_type' => 'page',
                'post_status' => 'publish',
                'post_title' => 'zz-converter-test-c-skill-' . $skillSeq,
            ]);
            $allCreatedPostIds[$spid] = true;
            $frag = '<style>.' . $pfx . 'box { padding: 28px; color: #334155; }</style>'
                . '<div class="' . $pfx . 'box" data-oxy-skill-prefix="' . $pfx . '" data-oxy-skill-collection="' . $col . '">Skill ' . $skillSeq . '</div>';
            $h2p = $runtime->htmlToPage($spid, $frag, ['collection' => $col, 'variables_collection' => $col]);
            if ($h2p instanceof WP_Error) {
                echo wp_json_encode(['ok' => false, 'step' => $step, 'op' => $op, 'error' => $h2p->get_error_message()]) . "\n";
                exit(1);
            }
            $live = $runtime->readDesignStore();
            $skillSelIds = [];
            foreach ($live['selectors'] as $s) {
                if (str_starts_with((string) ($s['name'] ?? ''), $pfx)) {
                    $skillSelIds[] = $s['id'];
                }
            }
            $modelPosts[$spid] = [
                'status' => 'active',
                'kind' => 'skill',
                'pages' => [],
                'revisions' => [],
                'removedClasses' => [],
                'undoable' => false,
                'skillPrefix' => $pfx,
                'skillCollection' => $col,
                'skillSelIds' => $skillSelIds,
            ];
            $opCounts['skill_build']++;
            break;
        }

        case 'skill_cleanup': {
            $spid = $activeSkillPosts[$randInt(0, count($activeSkillPosts) - 1)];
            $meta = $modelPosts[$spid];
            // Exact cleanup.cjs sequence via Oxygen abilities: change-post-status(trash) + delete-css-selectors.
            wp_trash_post($spid);
            if (!empty($meta['skillSelIds'])) {
                $ability = wp_get_ability('oxygen/delete-css-selectors');
                if (is_object($ability) && method_exists($ability, 'execute')) {
                    $ability->execute(['ids' => $meta['skillSelIds']]);
                }
            }
            wp_delete_post($spid, true);
            unset($modelPosts[$spid], $allCreatedPostIds[$spid]);
            $opCounts['skill_cleanup']++;
            break;
        }
    }
}

$elapsedOpsSec = round(microtime(true) - $tStart, 2);

// Capture actual post-120-op state on live Oxygen 6.2.3!
$actualStore = $runtime->readDesignStore();
$actualCss = $readSelectorsCss();
$actualNorm = $normalizeStore($actualStore);

// Check manual safety scan for unmodified orphans.
$unusedScan = $service->findUnusedImportedSelectors();
$unmodifiedOrphans = [];
foreach ($unusedScan['items'] ?? [] as $it) {
    if (empty($it['edited'])) {
        $unmodifiedOrphans[] = $it['name'];
    }
}

// Check zero dangling class IDs across surviving active pages.
$liveSelIds = [];
foreach ($actualStore['selectors'] as $s) {
    $liveSelIds[$s['id']] = true;
}
$danglingRefs = [];
foreach ($modelPosts as $pid => $meta) {
    if ($meta['status'] !== 'active') {
        continue;
    }
    $tree = $runtime->readTree($pid);
    if (!is_array($tree)) {
        continue;
    }
    foreach ($extractTreeClassIds($tree) as $cid) {
        if (!isset($liveSelIds[$cid])) {
            $danglingRefs[] = $pid . ':' . $cid;
        }
    }
}

// Check human-created and human-edited selectors survived untouched!
$actualByName = [];
foreach ($actualStore['selectors'] as $s) {
    $actualByName[$s['name']] = $s;
}
$humanPreserved = isset($actualByName['site-c-human-header'])
    && ImportJournal::hashValue($actualByName['site-c-human-header']) === ImportJournal::hashValue($humanSel1)
    && isset($actualByName['ohc-c-human-brand'])
    && ImportJournal::hashValue($actualByName['ohc-c-human-brand']) === ImportJournal::hashValue($humanSel2);
if ($humanEditedSelector !== null && $humanEditedName !== null) {
    $humanPreserved = $humanPreserved
        && isset($actualByName[$humanEditedName])
        && ImportJournal::hashValue($actualByName[$humanEditedName]) === ImportJournal::hashValue($humanEditedSelector);
}

// Snapshot surviving active models for fresh oracle comparison, then delete all stress-test posts.
$survivingActiveModels = [];
foreach ($modelPosts as $pid => $meta) {
    if ($meta['status'] === 'active') {
        $survivingActiveModels[$pid] = $meta;
    }
}
foreach (array_keys($allCreatedPostIds) as $pid) {
    wp_delete_post($pid, true);
}

// Reset store to baseline + human selectors (+ human-edited selector if edited), then freshly
// import ONLY the surviving active pages to produce the ground-truth live Oxygen oracle!
$oracleBaseSelectors = $baseSelectors;
$oracleBaseCols = $baseCollections;
if ($humanEditedSelector !== null && $humanEditedName !== null) {
    $oracleBaseSelectors[] = $humanEditedSelector;
    if (!in_array('Imported HTML', $oracleBaseCols, true)) {
        $oracleBaseCols[] = 'Imported HTML';
    }
}
$runtime->saveSelectors($oracleBaseSelectors, $oracleBaseCols);
$runtime->saveVariables($initialStore['variables'], $initialStore['variableCollections']);
$journal->registryStore()->replaceAll(StyleRegistryStore::KIND_SELECTOR, []);
$journal->registryStore()->replaceAll(StyleRegistryStore::KIND_VARIABLE, []);

if ($humanEditedSelector !== null && $humanEditedName !== null) {
    $origFooter = $buildPayload('footer');
    $refMethod = new ReflectionMethod($service, 'extractSelectorCssHashes');
    /** @var array<string, string> $hashes */
    $hashes = $refMethod->invoke($service, $origFooter->css);
    $journal->registryStore()->mutateEntries(
        StyleRegistryStore::KIND_SELECTOR,
        [$humanEditedName],
        static function (array &$entries) use ($humanEditedSelector, $humanEditedName, $hashes): void {
            $entries[$humanEditedName] = [
                'id' => $humanEditedSelector['id'],
                'name' => $humanEditedName,
                'hash' => 'pre-human-edit-hash',
                'cssHash' => $hashes[$humanEditedName] ?? '',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => true,
                'posts' => [],
                'trashedPosts' => [],
                'collection' => 'Imported HTML',
            ];
        }
    );
}

$oraclePostIds = [];
foreach ($survivingActiveModels as $origPid => $meta) {
    if ($meta['kind'] === 'skill') {
        $pfx = (string) $meta['skillPrefix'];
        $col = (string) $meta['skillCollection'];
        $spid = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => 'zz-converter-test-c-oracle-skill-' . $origPid,
        ]);
        $oraclePostIds[] = $spid;
        $frag = '<style>.' . $pfx . 'box { padding: 28px; color: #334155; }</style>'
            . '<div class="' . $pfx . 'box" data-oxy-skill-prefix="' . $pfx . '" data-oxy-skill-collection="' . $col . '">Skill</div>';
        $runtime->htmlToPage($spid, $frag, ['collection' => $col, 'variables_collection' => $col]);
        continue;
    }

    if ($meta['pages'] === []) {
        continue;
    }
    $removedSet = array_fill_keys($meta['removedClasses'], true);
    $freshPid = null;
    foreach ($meta['pages'] as $pageKey) {
        $payload = $buildPayload($pageKey, $removedSet);
        if (trim($payload->html) === '<div class="">Live ' . $pageKey . '</div>') {
            continue;
        }
        $target = $freshPid === null
            ? ImportTarget::createDraft('zz-converter-test-c-oracle-' . $origPid, 'page')
            : ImportTarget::existingPost($freshPid);
        $res = $service->import($payload, $target, ['prefix' => 'ohc-']);
        if ($res->success && $res->postId !== null) {
            $freshPid = (int) $res->postId;
            $oraclePostIds[] = $freshPid;
        }
    }
}
$runtime->regenerateCss(0);

$oracleStore = $runtime->readDesignStore();
$oracleCss = $readSelectorsCss();
$oracleNorm = $normalizeStore($oracleStore);

// Clean up oracle posts too.
foreach (array_unique($oraclePostIds) as $opid) {
    wp_delete_post($opid, true);
}

$cssByteIdentical = ($actualCss === $oracleCss);
$storeByteIdentical = ($actualNorm === $oracleNorm);

$output = [
    'ok' => $cssByteIdentical && $storeByteIdentical && $unmodifiedOrphans === [] && $danglingRefs === [] && $humanPreserved,
    'seed' => $seed,
    'totalOps' => array_sum($opCounts),
    'elapsedOpsSec' => $elapsedOpsSec,
    'opCounts' => $opCounts,
    'survivingActivePages' => count($survivingActiveModels),
    'actualSelectorCount' => count($actualStore['selectors']),
    'oracleSelectorCount' => count($oracleStore['selectors']),
    'actualSelectorsCssBytes' => strlen($actualCss),
    'oracleSelectorsCssBytes' => strlen($oracleCss),
    'cssByteIdentical' => $cssByteIdentical,
    'storeByteIdentical' => $storeByteIdentical,
    'unmodifiedOrphans' => $unmodifiedOrphans,
    'danglingActiveRefs' => $danglingRefs,
    'humanPreserved' => $humanPreserved,
];

if (!$cssByteIdentical || !$storeByteIdentical) {
    $output['actualSelectorNames'] = array_column($actualStore['selectors'], 'name');
    $output['oracleSelectorNames'] = array_column($oracleStore['selectors'], 'name');
    $output['actualNorm'] = $actualNorm;
    $output['oracleNorm'] = $oracleNorm;
}

echo wp_json_encode($output, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
exit($output['ok'] ? 0 : 1);
