<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use PHPUnit\Framework\TestCase;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use SplFileInfo;

final class FixtureIndexTest extends TestCase
{
    public function testFixtureIndexMatchesEveryHtmlFixtureOnDisk(): void
    {
        $fixtureRoot = dirname(__DIR__, 2) . '/fixtures/html';
        $indexPath = $fixtureRoot . '/fixture-index.json';

        $this->assertFileExists($indexPath);

        $index = json_decode((string) file_get_contents($indexPath), true);
        $this->assertIsArray($index);
        $this->assertSame(2, $index['version'] ?? null);

        $stableFixtures = $index['stableHtmlFixtures'] ?? null;
        $this->assertIsArray($stableFixtures);
        $this->assertCount(41, $stableFixtures);

        $indexedHtml = [];
        foreach ($stableFixtures as $entry) {
            $this->assertIsArray($entry);
            $this->assertIsString($entry['fixture'] ?? null);
            $this->assertNotSame('', trim((string) $entry['fixture']));
            $this->assertIsString($entry['title'] ?? null);
            $this->assertNotSame('', trim((string) $entry['title']));

            $fixture = str_replace('\\', '/', (string) $entry['fixture']);
            $path = $fixtureRoot . '/' . str_replace('/', DIRECTORY_SEPARATOR, $fixture);
            $this->assertFileExists($path, 'Missing fixture: ' . $fixture);
            $indexedHtml[] = $fixture;
        }

        sort($indexedHtml);
        $actualHtml = $this->discoverHtmlFixtures($fixtureRoot);
        $this->assertSame($actualHtml, $indexedHtml);
    }

    /**
     * @return list<string>
     */
    private function discoverHtmlFixtures(string $fixtureRoot): array
    {
        $fixtures = [];
        $iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($fixtureRoot));

        foreach ($iterator as $item) {
            if (!($item instanceof SplFileInfo) || !$item->isFile()) {
                continue;
            }

            if (strtolower($item->getExtension()) !== 'html') {
                continue;
            }

            $fixtures[] = str_replace('\\', '/', substr($item->getPathname(), strlen($fixtureRoot) + 1));
        }

        sort($fixtures);

        return $fixtures;
    }
}
