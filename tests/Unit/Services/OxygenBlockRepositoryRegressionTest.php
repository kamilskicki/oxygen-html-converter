<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Services\OxygenBlockRepository;
use PHPUnit\Framework\TestCase;

final class OxygenBlockRepositoryRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_next_post_id'] = 1;
    }

    public function testPresentMalformedBlockSettingsAreRejectedBeforeWriting(): void
    {
        $repository = new OxygenBlockRepository();
        foreach (['invalid', false, null, 17] as $settings) {
            $spec = $repository->buildBlockSpecFromCandidate($this->candidate());
            $spec['_breakdance_block_settings'] = $settings;
            $result = $repository->createOrUpdateBlockSpec($spec);

            $this->assertFalse($result['success'], var_export($settings, true));
            $this->assertSame(422, $result['status']);
            $this->assertSame([], $GLOBALS['__wp_posts']);
        }
    }

    public function testBlockSettingsRemainOptional(): void
    {
        $repository = new OxygenBlockRepository();
        $spec = $repository->buildBlockSpecFromCandidate($this->candidate());
        unset($spec['_breakdance_block_settings']);

        $this->assertTrue($repository->validateBlockSpec($spec)['valid']);
        $this->assertTrue($repository->createOrUpdateBlockSpec($spec)['success']);
    }

    public function testMalformedCandidateSettingsAreNotDiscardedDuringSpecConstruction(): void
    {
        $repository = new OxygenBlockRepository();
        foreach (['_breakdance_block_settings', 'blockSettings', 'blockSpec'] as $field) {
            foreach (['invalid', null] as $settings) {
                $candidate = $this->candidate();
                $candidate[$field] = $field === 'blockSpec'
                    ? ['_breakdance_block_settings' => $settings]
                    : $settings;
                $result = $repository->persistComponentCandidates([$candidate]);

                $this->assertFalse($result['success']);
                $this->assertSame(0, $result['created']);
                $this->assertSame([], $GLOBALS['__wp_posts']);
            }
        }
    }

    public function testEmptyPropertySchemaUsesGeneratedPropertiesForEligibilityAndResult(): void
    {
        $repository = new OxygenBlockRepository();
        $candidate = $this->candidate() + ['componentProperties' => []];
        $expected = $repository->buildBlockSpecFromCandidate($candidate)['sourceCandidate']['componentProperties'];
        $this->assertNotEmpty($expected['targets']);

        $result = $repository->persistComponentCandidates([$candidate]);

        $this->assertTrue($result['success']);
        $this->assertSame(1, $result['created']);
        $this->assertSame(count($expected['targets']), $result['createdBlocks'][0]['editablePropertyCount']);
        $this->assertSame($expected, $result['createdBlocks'][0]['componentProperties']);
    }

    public function testGeneratedPropertiesAreReturnedWhenEditableThresholdIsZero(): void
    {
        $repository = new OxygenBlockRepository();
        $candidate = $this->candidate() + ['componentProperties' => []];
        $expected = $repository->buildBlockSpecFromCandidate($candidate)['sourceCandidate']['componentProperties'];

        $result = $repository->persistComponentCandidates([$candidate], ['minEditableProperties' => 0]);

        $this->assertSame(1, $result['created']);
        $this->assertSame($expected, $result['createdBlocks'][0]['componentProperties'] ?? null);
    }

    public function testEditableTargetOnMalformedNodeReturnsValidationErrorInsteadOfThrowing(): void
    {
        $repository = new OxygenBlockRepository();
        $candidate = $this->candidate();
        $candidate['documentTree']['root']['children'][0]['data'] = 'invalid';
        $candidate['componentProperties'] = [
            'targets' => [['nodeId' => 1, 'propertyKey' => 'text', 'controlPath' => 'content.content.text']],
            'properties' => ['text' => 'Hello'],
        ];

        $result = $repository->persistComponentCandidates([$candidate]);

        $this->assertFalse($result['success']);
        $this->assertSame(0, $result['created']);
        $this->assertSame('block_persistence_failed', $result['skippedCandidates'][0]['reason']);
        $this->assertNotEmpty($result['errors']);
        $this->assertSame([], $GLOBALS['__wp_posts']);
    }

    public function testMalformedCandidatePostIdCannotOverwriteAnExistingBlock(): void
    {
        $repository = new OxygenBlockRepository();
        $created = $repository->createOrUpdateBlockSpec($repository->buildBlockSpecFromCandidate($this->candidate()));
        $this->assertSame(1, $created['postId']);
        foreach ([[1], true, 1.5, new \stdClass()] as $postId) {
            $candidate = $this->candidate();
            $candidate['post_title'] = 'Must not overwrite';
            $candidate['postId'] = $postId;
            $result = $repository->createOrUpdateBlockSpec($repository->buildBlockSpecFromCandidate($candidate));

            $this->assertFalse($result['success']);
            $this->assertSame(422, $result['status']);
            $this->assertSame('Regression Card', $GLOBALS['__wp_posts'][1]->post_title);
            $this->assertCount(1, $GLOBALS['__wp_posts']);
        }
    }

    public function testDirectBlockSpecRejectsMalformedIdAndAcceptsNumericStringId(): void
    {
        $repository = new OxygenBlockRepository();
        $spec = $repository->buildBlockSpecFromCandidate($this->candidate());
        $created = $repository->createOrUpdateBlockSpec($spec);
        $spec['ID'] = [1];
        $this->assertFalse($repository->createOrUpdateBlockSpec($spec)['success']);
        $spec['ID'] = (string) $created['postId'];
        $updated = $repository->createOrUpdateBlockSpec($spec);
        $this->assertTrue($updated['success']);
        $this->assertSame('updated', $updated['action']);
        $this->assertSame($created['postId'], $updated['postId']);
    }

    private function candidate(): array
    {
        return [
            'suggestedName' => 'regression-card',
            'count' => 3,
            'confidence' => 1.0,
            'documentTree' => [
                'root' => [
                    'id' => 0,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 1,
                        'data' => [
                            'type' => ElementTypes::TEXT,
                            'properties' => ['content' => ['content' => ['text' => 'Hello']]],
                        ],
                        'children' => [],
                    ]],
                ],
                '_nextNodeId' => 2,
                'exportedLookupTable' => [],
                'status' => 'exported',
            ],
        ];
    }
}
