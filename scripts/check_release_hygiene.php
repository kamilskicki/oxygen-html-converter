<?php

declare(strict_types=1);

require __DIR__ . '/release_common.php';

try {
    $root = release_repo_root();
    $version = release_plugin_version();
    $headerVersion = release_plugin_header_version();

    if ($version !== $headerVersion) {
        throw new RuntimeException(sprintf(
            'Plugin version mismatch: constant=%s header=%s',
            $version,
            $headerVersion
        ));
    }

    $requiredRuntimeAssets = [
        'compiler/ohc-compiler.js',
        'compiler/host-modern.css',
        'compiler/host-normalize.css',
    ];
    foreach ($requiredRuntimeAssets as $asset) {
        if (!is_file($root . '/' . $asset)) {
            throw new RuntimeException('Missing required runtime compiler asset: ' . $asset);
        }
    }

    if (!is_file($root . '/package-lock.json')) {
        throw new RuntimeException('package-lock.json is required for npm ci.');
    }

    $trackedFiles = release_run_command(['git', 'ls-files'], $root);
    release_require_success($trackedFiles);

    $forbiddenPatterns = [
        '.phpunit.cache',
        '.phpstan',
        '.screens',
        '.overhaul',
        '.php',
        '.tmp-*',
        'artifacts',
        '.worktrees',
        'tests/admin-ui/__screenshots__',
        '*.zip',
    ];

    $trackedArtifactFiles = [];
    foreach (preg_split('/\\R/', $trackedFiles['stdout']) ?: [] as $line) {
        $line = trim((string) $line);
        if ($line === '') {
            continue;
        }

        foreach ($forbiddenPatterns as $pattern) {
            if (release_path_matches_pattern($line, $pattern)) {
                $trackedArtifactFiles[] = $line;
                break;
            }
        }
    }

    if ($trackedArtifactFiles !== []) {
        throw new RuntimeException(
            'Tracked release/cache artifacts detected: ' . implode(', ', $trackedArtifactFiles)
        );
    }

    $requiredDistignoreEntries = [
        '.gitattributes',
        '.overhaul',
        '.php',
        '.phpunit.cache',
        '.phpstan',
        '.worktrees',
        '.screens',
        '.tmp-deploy',
        '.tmp-*',
        '.tmp-*/',
        'artifacts',
        'bin',
        'compiler/src',
        'fixtures',
        'vendor',
        'node_modules',
        'tests',
        'docs',
        'scripts',
        '*.zip',
        'package-lock.json',
        'phpcs.xml.dist',
        'phpstan.neon.dist',
    ];

    $patterns = release_distignore_patterns();
    foreach ($requiredDistignoreEntries as $entry) {
        if (!in_array($entry, $patterns, true)) {
            throw new RuntimeException('.distignore is missing required entry: ' . $entry);
        }
    }

    echo json_encode([
        'ok' => true,
        'version' => $version,
        'checkedRuntimeAssets' => $requiredRuntimeAssets,
        'checkedDistignoreEntries' => $requiredDistignoreEntries,
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (Throwable $e) {
    fwrite(STDERR, $e->getMessage() . PHP_EOL);
    exit(1);
}
