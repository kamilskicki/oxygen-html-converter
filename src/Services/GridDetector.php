<?php

namespace OxyHtmlConverter\Services;

/**
 * Service to detect and map Tailwind grid classes to Oxygen grid properties
 */
class GridDetector
{
    private OxygenValueNormalizer $valueNormalizer;

    public function __construct(?OxygenValueNormalizer $valueNormalizer = null)
    {
        $this->valueNormalizer = $valueNormalizer ?? new OxygenValueNormalizer();
    }

    /**
     * Map grid-cols-* classes to repeat syntax
     */
    public function getGridTemplateColumns(array $classNames): ?string
    {
        foreach ($classNames as $className) {
            if (preg_match('/^grid-cols-(\d+)$/', $className, $matches)) {
                $cols = $matches[1];
                return "repeat({$cols}, minmax(0, 1fr))";
            }
            
            // Handle arbitrary values like grid-cols-[200px_1fr]
            if (preg_match('/^grid-cols-\[(.+)\]$/', $className, $matches)) {
                $value = str_replace('_', ' ', $matches[1]);
                return $value;
            }
        }

        return null;
    }

    /**
     * Map gap-* classes to Oxygen gap properties
     */
    public function getGridGap(array $classNames): array
    {
        $gaps = [];
        
        foreach ($classNames as $className) {
            // gap-4 -> 1rem
            if (preg_match('/^gap-(\d+)$/', $className, $matches)) {
                $val = $matches[1] * 0.25;
                $gaps['gap'] = "{$val}rem";
            }
            // gap-x-4
            if (preg_match('/^gap-x-(\d+)$/', $className, $matches)) {
                $val = $matches[1] * 0.25;
                $gaps['column-gap'] = "{$val}rem";
            }
            // gap-y-4
            if (preg_match('/^gap-y-(\d+)$/', $className, $matches)) {
                $val = $matches[1] * 0.25;
                $gaps['row-gap'] = "{$val}rem";
            }
        }

        return $gaps;
    }

    /**
     * Get all grid properties for an element
     */
    public function getGridProperties(string $classes): array
    {
        $classNames = preg_split('/\s+/', trim($classes), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $properties = [];
        $isGrid = false;

        foreach ($classNames as $className) {
            if (preg_match('/^grid-(?:cols|rows)-/', $className) || $className === 'grid') {
                $isGrid = true;
                break;
            }
        }

        if ($isGrid) {
            $properties['display'] = 'grid';

            foreach ($classNames as $className) {
                if (preg_match('/^grid-cols-(\d+)$/', $className, $matches)) {
                    $properties['grid']['simple_grid_template_columns'] = $matches[1];
                    continue;
                }

                if (preg_match('/^grid-rows-(\d+)$/', $className, $matches)) {
                    $properties['grid']['simple_grid_template_rows'] = $matches[1];
                }
            }
            
            $cols = $this->getGridTemplateColumns($classNames);
            if ($cols && !isset($properties['grid']['simple_grid_template_columns'])) {
                $normalizedCols = $this->valueNormalizer->normalizeForPath(
                    ['layout', 'grid_template_columns', '0', 'size'],
                    $cols,
                    'grid-template-columns'
                );
                if ($normalizedCols !== null) {
                    $properties['grid']['enable_advanced_mode'] = true;
                    $properties['grid_template_columns'][0]['size'] = $normalizedCols;
                }
            }
            
            $gaps = $this->getGridGap($classNames);
            foreach ($gaps as $key => $val) {
                if ($key === 'gap') {
                    $properties['gap']['row'] = $this->valueNormalizer->normalizeForPath(
                        ['layout', 'gap', 'row'],
                        $val,
                        'row-gap'
                    );
                    $properties['gap']['column'] = $this->valueNormalizer->normalizeForPath(
                        ['layout', 'gap', 'column'],
                        $val,
                        'column-gap'
                    );
                    continue;
                }

                if ($key === 'column-gap') {
                    $properties['gap']['column'] = $this->valueNormalizer->normalizeForPath(
                        ['layout', 'gap', 'column'],
                        $val,
                        'column-gap'
                    );
                    continue;
                }

                if ($key === 'row-gap') {
                    $properties['gap']['row'] = $this->valueNormalizer->normalizeForPath(
                        ['layout', 'gap', 'row'],
                        $val,
                        'row-gap'
                    );
                    continue;
                }

                $properties[$key] = $val;
            }
        }

        return $properties;
    }
}
