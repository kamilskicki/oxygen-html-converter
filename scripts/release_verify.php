<?php

declare(strict_types=1);

require __DIR__ . '/release_common.php';

try {
    $root = release_repo_root();
    $processOptions = [];
    foreach ($argv as $argument) {
        if (preg_match('/^--timeout=(.+)$/', $argument, $matches) === 1) {
            $processOptions['timeoutSeconds'] = $matches[1];
        }
        if (preg_match('/^--output-cap=(.+)$/', $argument, $matches) === 1) {
            $processOptions['outputLimitBytes'] = $matches[1];
        }
    }

    $checks = [
        ['php', 'scripts/check_release_hygiene.php'],
        ['npm', 'ci', '--ignore-scripts', '--dry-run'],
        ['composer', 'install', '--no-interaction', '--prefer-dist', '--dry-run'],
        ['npm', 'run', 'check'],
        ['php', 'scripts/build-release.php'],
    ];

    foreach ($checks as $command) {
        $result = release_run_command($command, $root, $processOptions);
        release_require_success($result);
    }

    $zipPath = sprintf('%s/artifacts/release/oxygen-html-converter-%s.zip', $root, release_plugin_version());
    if (!is_file($zipPath)) {
        throw new RuntimeException('Expected release ZIP was not created: ' . $zipPath);
    }

    $entries = release_zip_entries($zipPath);
    $requiredEntries = [
        'oxygen-html-converter/oxygen-html-converter.php',
        'oxygen-html-converter/compiler/ohc-compiler.js',
        'oxygen-html-converter/compiler/host-modern.css',
        'oxygen-html-converter/compiler/host-normalize.css',
    ];
    foreach ($requiredEntries as $requiredEntry) {
        if (!in_array($requiredEntry, $entries, true)) {
            throw new RuntimeException('Release ZIP is missing required entry: ' . $requiredEntry);
        }
    }

    $forbiddenEntries = [
        'oxygen-html-converter/.gitattributes',
        'oxygen-html-converter/.overhaul/',
        'oxygen-html-converter/bin/',
        'oxygen-html-converter/compiler/src/',
        'oxygen-html-converter/fixtures/',
        'oxygen-html-converter/tests/',
        'oxygen-html-converter/docs/',
        'oxygen-html-converter/scripts/',
        'oxygen-html-converter/node_modules/',
        'oxygen-html-converter/vendor/',
        'oxygen-html-converter/.phpunit.cache/',
        'oxygen-html-converter/.phpstan/',
        'oxygen-html-converter/.worktrees/',
        'oxygen-html-converter/.screens/',
    ];

    foreach ($entries as $entry) {
        foreach ($forbiddenEntries as $forbiddenPrefix) {
            if (str_starts_with($entry, $forbiddenPrefix)) {
                throw new RuntimeException('Release ZIP contains forbidden entry: ' . $entry);
            }
        }

        if (preg_match('#^oxygen-html-converter/\.tmp(?:-|/)#', $entry) === 1) {
            throw new RuntimeException('Release ZIP contains forbidden temp entry: ' . $entry);
        }
    }

    echo json_encode([
        'ok' => true,
        'zipPath' => $zipPath,
        'entryCount' => count($entries),
        'requiredEntries' => $requiredEntries,
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (Throwable $e) {
    fwrite(STDERR, $e->getMessage() . PHP_EOL);
    exit(1);
}
