<?php

require_once __DIR__ . '/../vendor/autoload.php';

// Ensure OxyHtmlConverter\* classes resolve from THIS checkout even when vendor/
// is symlinked to another worktree.
spl_autoload_register(static function (string $class): void {
    $prefixes = [
        'OxyHtmlConverter\\Tests\\' => __DIR__ . '/',
        'OxyHtmlConverter\\' => dirname(__DIR__) . '/src/',
    ];

    foreach ($prefixes as $prefix => $baseDir) {
        $len = strlen($prefix);
        if (strncmp($prefix, $class, $len) !== 0) {
            continue;
        }

        $file = $baseDir . str_replace('\\', '/', substr($class, $len)) . '.php';
        if (is_file($file)) {
            require_once $file;
            return;
        }
    }
}, true, true);

// Define any constants needed by the plugin if necessary
if (!defined('ABSPATH')) {
    define('ABSPATH', __DIR__ . '/');
}

if (!defined('OXY_HTML_CONVERTER_URL')) {
    define('OXY_HTML_CONVERTER_URL', 'http://example.test/wp-content/plugins/oxygen-html-converter/');
}

if (!defined('OXY_HTML_CONVERTER_VERSION')) {
    define('OXY_HTML_CONVERTER_VERSION', '1.0.0-test');
}

if (!defined('OXY_HTML_CONVERTER_API_VERSION')) {
    define('OXY_HTML_CONVERTER_API_VERSION', '1.0.0');
}

if (!defined('OBJECT')) {
    define('OBJECT', 'OBJECT');
}

if (!class_exists('WP_Post')) {
    class WP_Post
    {
        public int $ID;
        public string $post_type = 'page';
        public string $post_status = 'draft';
        public string $post_title = '';
        public string $post_name = '';
        public string $post_content = '';

        /**
         * @param array<string, mixed> $data
         */
        public function __construct(array $data)
        {
            foreach ($data as $key => $value) {
                $key = (string) $key;

                if (!property_exists($this, $key)) {
                    continue;
                }

                if ($key === 'ID') {
                    $this->ID = (int) $value;
                } else {
                    $this->{$key} = (string) $value;
                }
            }
        }
    }
}

if (!class_exists('WP_Error')) {
    class WP_Error
    {
        public function __construct(private readonly string $message = '')
        {
        }

        public function get_error_message(): string
        {
            return $this->message;
        }
    }
}

if (!class_exists('WP_Term')) {
    class WP_Term
    {
        public int $term_id = 0;
        public string $name = '';
        public string $slug = '';
        public string $taxonomy = 'nav_menu';

        /**
         * @param array<string, mixed> $data
         */
        public function __construct(array $data)
        {
            foreach ($data as $key => $value) {
                $key = (string) $key;

                if (!property_exists($this, $key)) {
                    continue;
                }

                if ($key === 'term_id') {
                    $this->term_id = (int) $value;
                } else {
                    $this->{$key} = (string) $value;
                }
            }
        }
    }
}

// Minimal WordPress test stubs for pure unit tests.
$GLOBALS['__test_wp_filters'] = $GLOBALS['__test_wp_filters'] ?? [];
$GLOBALS['__wp_send_json_last'] = null;
$GLOBALS['__wp_check_ajax_referer'] = true;
$GLOBALS['__wp_current_user_can'] = true;
$GLOBALS['__wp_options'] = $GLOBALS['__wp_options'] ?? [];
$GLOBALS['__wp_options_autoload'] = $GLOBALS['__wp_options_autoload'] ?? [];
$GLOBALS['__wp_registered_settings'] = [];
$GLOBALS['__wp_admin_pages'] = [];
$GLOBALS['__wp_enqueued_scripts'] = [];
$GLOBALS['__wp_enqueued_styles'] = [];
$GLOBALS['__wp_registered_styles'] = [];
$GLOBALS['__wp_inline_styles'] = [];
$GLOBALS['__wp_localized_scripts'] = [];
$GLOBALS['__wp_posts'] = $GLOBALS['__wp_posts'] ?? [];
$GLOBALS['__wp_post_meta'] = $GLOBALS['__wp_post_meta'] ?? [];
$GLOBALS['__wp_user_meta'] = $GLOBALS['__wp_user_meta'] ?? [];
$GLOBALS['__wp_transients'] = $GLOBALS['__wp_transients'] ?? [];
$GLOBALS['__wp_current_user_id'] = $GLOBALS['__wp_current_user_id'] ?? 1;
$GLOBALS['__wp_last_redirect'] = null;
$GLOBALS['__wp_next_post_id'] = $GLOBALS['__wp_next_post_id'] ?? 1;
$GLOBALS['__wp_cleaned_post_cache'] = $GLOBALS['__wp_cleaned_post_cache'] ?? [];
$GLOBALS['__wp_nav_menus'] = $GLOBALS['__wp_nav_menus'] ?? [];
$GLOBALS['__wp_nav_menu_items'] = $GLOBALS['__wp_nav_menu_items'] ?? [];
$GLOBALS['__wp_next_nav_menu_id'] = $GLOBALS['__wp_next_nav_menu_id'] ?? 1;
$GLOBALS['__wp_next_nav_menu_item_id'] = $GLOBALS['__wp_next_nav_menu_item_id'] ?? 1000;
$GLOBALS['__wp_theme_mods'] = $GLOBALS['__wp_theme_mods'] ?? [];

if (!function_exists('add_filter')) {
    function add_filter($tag, $function_to_add, $priority = 10, $accepted_args = 1)
    {
        $GLOBALS['__test_wp_filters'][$tag] = $GLOBALS['__test_wp_filters'][$tag] ?? [];
        $GLOBALS['__test_wp_filters'][$tag][$priority] = $GLOBALS['__test_wp_filters'][$tag][$priority] ?? [];
        $GLOBALS['__test_wp_filters'][$tag][$priority][] = [
            'callback' => $function_to_add,
            'accepted_args' => (int) $accepted_args,
        ];
        return true;
    }
}

if (!function_exists('add_action')) {
    function add_action($tag, $function_to_add, $priority = 10, $accepted_args = 1)
    {
        return add_filter($tag, $function_to_add, $priority, $accepted_args);
    }
}

if (!function_exists('remove_all_filters')) {
    function remove_all_filters($tag = null)
    {
        if ($tag === null) {
            $GLOBALS['__test_wp_filters'] = [];
            return true;
        }

        unset($GLOBALS['__test_wp_filters'][$tag]);
        return true;
    }
}

if (!function_exists('remove_all_actions')) {
    function remove_all_actions($tag = null)
    {
        return remove_all_filters($tag);
    }
}

if (!function_exists('apply_filters')) {
    function apply_filters($tag, $value, ...$args)
    {
        if (empty($GLOBALS['__test_wp_filters'][$tag])) {
            return $value;
        }

        ksort($GLOBALS['__test_wp_filters'][$tag]);

        foreach ($GLOBALS['__test_wp_filters'][$tag] as $callbacks) {
            foreach ($callbacks as $item) {
                $accepted = max(1, (int) ($item['accepted_args'] ?? 1));
                $params = array_slice(array_merge([$value], $args), 0, $accepted);
                $value = call_user_func_array($item['callback'], $params);
            }
        }

        return $value;
    }
}

if (!function_exists('do_action')) {
    function do_action($tag, ...$args)
    {
        if (empty($GLOBALS['__test_wp_filters'][$tag])) {
            return null;
        }

        ksort($GLOBALS['__test_wp_filters'][$tag]);

        foreach ($GLOBALS['__test_wp_filters'][$tag] as $callbacks) {
            foreach ($callbacks as $item) {
                $accepted = max(0, (int) ($item['accepted_args'] ?? 1));
                $params = array_slice($args, 0, $accepted);
                call_user_func_array($item['callback'], $params);
            }
        }

        return null;
    }
}

if (!function_exists('wp_parse_args')) {
    function wp_parse_args($args, $defaults = [])
    {
        return array_merge($defaults, (array) $args);
    }
}

if (!function_exists('sanitize_text_field')) {
    function sanitize_text_field($str)
    {
        return is_string($str) ? trim($str) : '';
    }
}

if (!function_exists('sanitize_title')) {
    function sanitize_title($title)
    {
        $title = strtolower(trim((string) $title));
        $title = preg_replace('/[^a-z0-9]+/', '-', $title) ?? '';
        return trim($title, '-');
    }
}

if (!function_exists('__')) {
    function __($text, $domain = null)
    {
        return (string) $text;
    }
}

if (!function_exists('_n')) {
    function _n($single, $plural, $number, $domain = null)
    {
        unset($domain);
        return ((int) $number === 1) ? (string) $single : (string) $plural;
    }
}

if (!function_exists('esc_html__')) {
    function esc_html__($text, $domain = null)
    {
        return (string) $text;
    }
}

if (!function_exists('esc_attr__')) {
    function esc_attr__($text, $domain = null)
    {
        return (string) $text;
    }
}

if (!function_exists('esc_html')) {
    function esc_html($text)
    {
        return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
    }
}

if (!function_exists('esc_attr')) {
    function esc_attr($text)
    {
        return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
    }
}

if (!function_exists('esc_url')) {
    function esc_url($url)
    {
        return (string) $url;
    }
}

if (!function_exists('wp_unslash')) {
    function wp_unslash($value)
    {
        if (!empty($GLOBALS['__wp_track_unslash_calls'])) {
            $GLOBALS['__wp_unslash_calls'] = (int) ($GLOBALS['__wp_unslash_calls'] ?? 0) + 1;
        }

        if (!empty($GLOBALS['__wp_apply_unslash'])) {
            if (is_array($value)) {
                return array_map('wp_unslash', $value);
            }

            return is_string($value) ? stripslashes($value) : $value;
        }

        return $value;
    }
}

if (!function_exists('wp_slash')) {
    function wp_slash($value)
    {
        if (is_array($value)) {
            return array_map('wp_slash', $value);
        }

        return is_string($value) ? addslashes($value) : $value;
    }
}

if (!function_exists('wp_json_encode')) {
    function wp_json_encode($value, $flags = 0, $depth = 512)
    {
        return json_encode($value, $flags, $depth);
    }
}

if (!function_exists('esc_url_raw')) {
    function esc_url_raw($url)
    {
        return is_string($url) ? $url : '';
    }
}

if (!function_exists('absint')) {
    function absint($maybeint)
    {
        return abs((int) $maybeint);
    }
}

if (!function_exists('get_option')) {
    function get_option($option, $default = false)
    {
        $value = $GLOBALS['__wp_options'][$option] ?? $default;

        return function_exists('apply_filters')
            ? apply_filters('option_' . (string) $option, $value, (string) $option)
            : $value;
    }
}

if (!function_exists('update_option')) {
    function update_option($option, $value, $autoload = null)
    {
        $option = (string) $option;
        $oldExists = array_key_exists($option, $GLOBALS['__wp_options']);
        $oldValue = $oldExists ? $GLOBALS['__wp_options'][$option] : null;

        $GLOBALS['__wp_options'][$option] = $value;
        if ($autoload !== null) {
            $GLOBALS['__wp_options_autoload'][$option] = (bool) $autoload;
        } elseif (!$oldExists) {
            $GLOBALS['__wp_options_autoload'][$option] = true;
        }

        return !$oldExists || $oldValue !== $value;
    }
}

if (!function_exists('delete_option')) {
    function delete_option($option)
    {
        unset($GLOBALS['__wp_options'][$option], $GLOBALS['__wp_options_autoload'][$option]);
        return true;
    }
}

if (!function_exists('wp_load_alloptions')) {
    /**
     * @return array<string, mixed>
     */
    function wp_load_alloptions()
    {
        $all = [];
        foreach ($GLOBALS['__wp_options'] ?? [] as $key => $val) {
            if (!isset($GLOBALS['__wp_options_autoload'][$key]) || $GLOBALS['__wp_options_autoload'][$key] === true) {
                $all[$key] = $val;
            }
        }
        return $all;
    }
}

if (!function_exists('wp_set_option_autoload')) {
    function wp_set_option_autoload($option, $autoload)
    {
        $option = (string) $option;
        if (!array_key_exists($option, $GLOBALS['__wp_options'] ?? [])) {
            return false;
        }
        $GLOBALS['__wp_options_autoload'][$option] = (bool) $autoload;
        return true;
    }
}

if (!function_exists('is_wp_error')) {
    function is_wp_error($thing)
    {
        return $thing instanceof WP_Error;
    }
}

if (!function_exists('wp_insert_post')) {
    function wp_insert_post($postarr, $wp_error = false)
    {
        if (!is_array($postarr)) {
            return $wp_error ? new WP_Error('Invalid post payload.') : 0;
        }

        $postId = (int) ($GLOBALS['__wp_next_post_id'] ?? 1);
        $GLOBALS['__wp_next_post_id'] = $postId + 1;
        $postarr['ID'] = $postId;
        $postarr['post_name'] = isset($postarr['post_name']) && trim((string) $postarr['post_name']) !== ''
            ? sanitize_title($postarr['post_name'])
            : sanitize_title($postarr['post_title'] ?? ('post-' . $postId));
        $GLOBALS['__wp_posts'][$postId] = new WP_Post($postarr);

        return $postId;
    }
}

if (!function_exists('wp_update_post')) {
    function wp_update_post($postarr, $wp_error = false)
    {
        if (!is_array($postarr) || empty($postarr['ID']) || empty($GLOBALS['__wp_posts'][(int) $postarr['ID']])) {
            return $wp_error ? new WP_Error('Post not found.') : 0;
        }

        $postId = (int) $postarr['ID'];
        $existing = $GLOBALS['__wp_posts'][$postId];
        $data = [
            'ID' => $postId,
            'post_type' => $postarr['post_type'] ?? $existing->post_type,
            'post_status' => $postarr['post_status'] ?? $existing->post_status,
            'post_title' => $postarr['post_title'] ?? $existing->post_title,
            'post_name' => isset($postarr['post_name']) ? sanitize_title($postarr['post_name']) : $existing->post_name,
            'post_content' => $postarr['post_content'] ?? $existing->post_content,
        ];
        $GLOBALS['__wp_posts'][$postId] = new WP_Post($data);

        return $postId;
    }
}

if (!function_exists('get_page_by_path')) {
    function get_page_by_path($page_path, $output = OBJECT, $post_type = 'page')
    {
        $slug = sanitize_title($page_path);

        foreach ($GLOBALS['__wp_posts'] as $post) {
            if ($post instanceof WP_Post && $post->post_type === $post_type && $post->post_name === $slug) {
                return $post;
            }
        }

        return null;
    }
}

if (!function_exists('wp_delete_post')) {
    function wp_delete_post($postid, $force_delete = false)
    {
        $postId = (int) $postid;
        foreach ($GLOBALS['__wp_nav_menu_items'] ?? [] as $menuId => $items) {
            if (isset($items[$postId])) {
                $item = $items[$postId];
                unset($GLOBALS['__wp_nav_menu_items'][$menuId][$postId]);
                return $item;
            }
        }

        $post = $GLOBALS['__wp_posts'][$postId] ?? null;
        unset($GLOBALS['__wp_posts'][$postId], $GLOBALS['__wp_post_meta'][$postId]);
        return $post;
    }
}

if (!function_exists('wp_get_nav_menu_object')) {
    function wp_get_nav_menu_object($menu)
    {
        if (is_object($menu) && isset($menu->term_id)) {
            return $menu;
        }

        $lookup = is_numeric($menu) ? (int) $menu : sanitize_title((string) $menu);
        foreach ($GLOBALS['__wp_nav_menus'] as $navMenu) {
            if (!is_object($navMenu)) {
                continue;
            }

            if (is_int($lookup) && (int) $navMenu->term_id === $lookup) {
                return $navMenu;
            }

            if (!is_int($lookup)
                && ((string) $navMenu->slug === $lookup || sanitize_title((string) $navMenu->name) === $lookup)
            ) {
                return $navMenu;
            }
        }

        return false;
    }
}

if (!function_exists('wp_create_nav_menu')) {
    function wp_create_nav_menu($menu_name)
    {
        $name = trim((string) $menu_name);
        if ($name === '') {
            return new WP_Error('Invalid menu name.');
        }

        $existing = wp_get_nav_menu_object($name);
        if (is_object($existing)) {
            return (int) $existing->term_id;
        }

        $menuId = (int) ($GLOBALS['__wp_next_nav_menu_id'] ?? 1);
        $GLOBALS['__wp_next_nav_menu_id'] = $menuId + 1;
        $GLOBALS['__wp_nav_menus'][$menuId] = (object) [
            'term_id' => $menuId,
            'name' => $name,
            'slug' => sanitize_title($name),
            'taxonomy' => 'nav_menu',
        ];
        $GLOBALS['__wp_nav_menu_items'][$menuId] = $GLOBALS['__wp_nav_menu_items'][$menuId] ?? [];

        return $menuId;
    }
}

if (!function_exists('wp_get_nav_menu_items')) {
    function wp_get_nav_menu_items($menu)
    {
        $menuObject = wp_get_nav_menu_object($menu);
        if (!is_object($menuObject)) {
            return [];
        }

        return array_values($GLOBALS['__wp_nav_menu_items'][(int) $menuObject->term_id] ?? []);
    }
}

if (!function_exists('wp_update_nav_menu_item')) {
    function wp_update_nav_menu_item($menu_id, $menu_item_db_id, $menu_item_data = [])
    {
        if (isset($GLOBALS['__wp_update_nav_menu_item_result'])) {
            $result = is_callable($GLOBALS['__wp_update_nav_menu_item_result'])
                ? $GLOBALS['__wp_update_nav_menu_item_result']($menu_id, $menu_item_db_id, $menu_item_data)
                : $GLOBALS['__wp_update_nav_menu_item_result'];
            if ($result !== null) {
                return $result;
            }
        }

        $menuId = (int) $menu_id;
        if (!isset($GLOBALS['__wp_nav_menus'][$menuId])) {
            return new WP_Error('Menu not found.');
        }

        $itemId = (int) $menu_item_db_id;
        if ($itemId < 1) {
            $itemId = (int) ($GLOBALS['__wp_next_nav_menu_item_id'] ?? 1000);
            $GLOBALS['__wp_next_nav_menu_item_id'] = $itemId + 1;
        }

        $GLOBALS['__wp_nav_menu_items'][$menuId][$itemId] = (object) [
            'ID' => $itemId,
            'db_id' => $itemId,
            'menu_item_parent' => (string) ($menu_item_data['menu-item-parent-id'] ?? '0'),
            'object_id' => (string) ($menu_item_data['menu-item-object-id'] ?? '0'),
            'object' => (string) ($menu_item_data['menu-item-object'] ?? ''),
            'type' => (string) ($menu_item_data['menu-item-type'] ?? ''),
            'title' => (string) ($menu_item_data['menu-item-title'] ?? ''),
            'url' => (string) ($menu_item_data['menu-item-url'] ?? ''),
            'menu_order' => (int) ($menu_item_data['menu-item-position'] ?? 0),
            'post_status' => (string) ($menu_item_data['menu-item-status'] ?? 'publish'),
        ];

        return $itemId;
    }
}

if (!function_exists('wp_delete_nav_menu')) {
    function wp_delete_nav_menu($menu)
    {
        $menuObject = wp_get_nav_menu_object($menu);
        if (!is_object($menuObject)) {
            return false;
        }

        $menuId = (int) $menuObject->term_id;
        unset($GLOBALS['__wp_nav_menus'][$menuId], $GLOBALS['__wp_nav_menu_items'][$menuId]);
        return true;
    }
}

if (!function_exists('get_theme_mod')) {
    function get_theme_mod($name, $default = false)
    {
        return $GLOBALS['__wp_theme_mods'][$name] ?? $default;
    }
}

if (!function_exists('set_theme_mod')) {
    function set_theme_mod($name, $value)
    {
        $GLOBALS['__wp_theme_mods'][$name] = $value;
    }
}

if (!function_exists('remove_theme_mod')) {
    function remove_theme_mod($name)
    {
        unset($GLOBALS['__wp_theme_mods'][$name]);
    }
}

if (!function_exists('get_permalink')) {
    function get_permalink($post)
    {
        $postId = $post instanceof WP_Post ? $post->ID : (int) $post;
        return 'http://example.test/?page_id=' . $postId;
    }
}

if (!function_exists('clean_post_cache')) {
    function clean_post_cache($post)
    {
        $GLOBALS['__wp_cleaned_post_cache'][] = $post instanceof WP_Post ? $post->ID : (int) $post;
    }
}

if (!function_exists('update_post_meta')) {
    function update_post_meta($post_id, $meta_key, $meta_value)
    {
        $postId = (int) $post_id;
        $GLOBALS['__wp_post_meta'][$postId] = $GLOBALS['__wp_post_meta'][$postId] ?? [];
        $GLOBALS['__wp_post_meta'][$postId][(string) $meta_key] = $meta_value;
        return true;
    }
}

if (!function_exists('get_post_meta')) {
    function get_post_meta($post_id, $key = '', $single = false)
    {
        $postId = (int) $post_id;
        $meta = $GLOBALS['__wp_post_meta'][$postId] ?? [];

        if ($key === '') {
            return $meta;
        }

        if (!array_key_exists((string) $key, $meta)) {
            return $single ? '' : [];
        }

        $value = $meta[(string) $key];
        if (
            is_string($value)
            && (
                (string) $key === '_oxy_html_converter_import_manifest'
                || !empty($GLOBALS['__wp_get_post_meta_returns_unslashed'])
            )
        ) {
            $value = stripslashes($value);
        }

        return $single ? $value : [$value];
    }
}

if (!function_exists('delete_post_meta')) {
    function delete_post_meta($post_id, $meta_key)
    {
        $postId = (int) $post_id;
        unset($GLOBALS['__wp_post_meta'][$postId][(string) $meta_key]);
        return true;
    }
}

if (!function_exists('register_setting')) {
    function register_setting($group, $name, $args = [])
    {
        $GLOBALS['__wp_registered_settings'][$name] = [
            'group' => $group,
            'args' => $args,
        ];
        return true;
    }
}

if (!function_exists('settings_fields')) {
    function settings_fields($group)
    {
        echo '<input type="hidden" name="option_page" value="' . esc_attr((string) $group) . '">';
    }
}

if (!function_exists('submit_button')) {
    function submit_button($text = null, $type = 'primary', $name = 'submit', $wrap = true)
    {
        echo '<button type="submit" name="' . esc_attr((string) $name) . '" class="button ' . esc_attr((string) $type) . '">' . esc_html((string) $text) . '</button>';
    }
}

if (!function_exists('selected')) {
    function selected($selected, $current = true, $echo = true)
    {
        $result = ((string) $selected === (string) $current) ? 'selected="selected"' : '';
        if ($echo) {
            // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- WordPress selected() emits an attribute fragment.
            echo $result;
        }
        return $result;
    }
}

if (!function_exists('admin_url')) {
    function admin_url($path = '')
    {
        return 'http://example.test/wp-admin/' . ltrim((string) $path, '/');
    }
}

if (!function_exists('wp_create_nonce')) {
    function wp_create_nonce($action = -1)
    {
        return 'test-nonce';
    }
}

if (!function_exists('add_submenu_page')) {
    function add_submenu_page($parent_slug, $page_title, $menu_title, $capability, $menu_slug, $callback = '')
    {
        $GLOBALS['__wp_admin_pages'][] = compact('parent_slug', 'page_title', 'menu_title', 'capability', 'menu_slug', 'callback');
        return $menu_slug;
    }
}

if (!function_exists('add_management_page')) {
    function add_management_page($page_title, $menu_title, $capability, $menu_slug, $callback = '')
    {
        $GLOBALS['__wp_admin_pages'][] = compact('page_title', 'menu_title', 'capability', 'menu_slug', 'callback');
        return $menu_slug;
    }
}

if (!function_exists('is_admin')) {
    function is_admin()
    {
        return !empty($GLOBALS['__wp_is_admin']);
    }
}

if (!function_exists('wp_enqueue_style')) {
    function wp_enqueue_style($handle, $src = '', $deps = [], $ver = false, $media = 'all')
    {
        $GLOBALS['__wp_enqueued_styles'][$handle] = compact('src', 'deps', 'ver', 'media');
    }
}

if (!function_exists('wp_register_style')) {
    function wp_register_style($handle, $src = '', $deps = [], $ver = false, $media = 'all')
    {
        $GLOBALS['__wp_registered_styles'][$handle] = compact('src', 'deps', 'ver', 'media');
        return true;
    }
}

if (!function_exists('wp_add_inline_style')) {
    function wp_add_inline_style($handle, $data)
    {
        $GLOBALS['__wp_inline_styles'][$handle] = $GLOBALS['__wp_inline_styles'][$handle] ?? [];
        $GLOBALS['__wp_inline_styles'][$handle][] = (string) $data;
        return true;
    }
}

if (!function_exists('wp_enqueue_script')) {
    function wp_enqueue_script($handle, $src = '', $deps = [], $ver = false, $in_footer = false)
    {
        $GLOBALS['__wp_enqueued_scripts'][$handle] = compact('src', 'deps', 'ver', 'in_footer');
    }
}

if (!function_exists('wp_localize_script')) {
    function wp_localize_script($handle, $object_name, $l10n)
    {
        $GLOBALS['__wp_localized_scripts'][$handle] = [
            'object_name' => $object_name,
            'l10n' => $l10n,
        ];
    }
}

if (!function_exists('wp_script_is')) {
    function wp_script_is($handle, $status = 'enqueued')
    {
        return isset($GLOBALS['__wp_enqueued_scripts'][$handle]);
    }
}

if (!function_exists('wp_die')) {
    function wp_die($message = '')
    {
        throw new RuntimeException(esc_html((string) $message));
    }
}

if (!function_exists('check_ajax_referer')) {
    function check_ajax_referer($action = -1, $query_arg = false, $stop = true)
    {
        $value = $GLOBALS['__wp_check_ajax_referer'] ?? true;
        if (is_callable($value)) {
            return (bool) call_user_func($value, $action, $query_arg, $stop);
        }
        return (bool) $value;
    }
}

if (!function_exists('current_user_can')) {
    function current_user_can($capability, ...$args)
    {
        $GLOBALS['__wp_current_user_can_last_capability'] = $capability;
        $GLOBALS['__wp_current_user_can_last_args'] = $args;
        $value = $GLOBALS['__wp_current_user_can'] ?? true;
        if (is_callable($value)) {
            return (bool) call_user_func($value, $capability, ...$args);
        }
        return (bool) $value;
    }
}

if (!function_exists('wp_send_json_error')) {
    function wp_send_json_error($data = null, $status_code = null)
    {
        $GLOBALS['__wp_send_json_last'] = [
            'success' => false,
            'data' => $data,
            'status_code' => $status_code,
        ];
        return null;
    }
}

if (!function_exists('wp_send_json_success')) {
    function wp_send_json_success($data = null, $status_code = null)
    {
        $GLOBALS['__wp_send_json_last'] = [
            'success' => true,
            'data' => $data,
            'status_code' => $status_code,
        ];
        return null;
    }
}

if (!function_exists('post_type_exists')) {
    function post_type_exists(string $post_type): bool
    {
        $types = $GLOBALS['__wp_post_types'] ?? [
            'page',
            'post',
            'oxygen_template',
            'oxygen_header',
            'oxygen_footer',
            'oxygen_block',
            'oxygen_part',
            'breakdance_popup',
            'breakdance_acf_block',
        ];
        return is_array($types) && in_array($post_type, $types, true);
    }
}

if (!function_exists('get_post_types')) {
    /**
     * @param array<string, mixed> $args
     * @return array<string, string>
     */
    function get_post_types(array $args = [], string $output = 'names'): array
    {
        unset($args, $output);
        $types = $GLOBALS['__wp_public_post_types'] ?? ['page', 'post'];
        $result = [];
        foreach ((array) $types as $t) {
            if (is_string($t) && $t !== '') {
                $result[$t] = $t;
            }
        }
        return $result;
    }
}

if (!function_exists('get_current_user_id')) {
    function get_current_user_id(): int
    {
        return (int) ($GLOBALS['__wp_current_user_id'] ?? 1);
    }
}

if (!function_exists('get_user_meta')) {
    function get_user_meta(int $user_id, string $key = '', bool $single = false): mixed
    {
        $meta = $GLOBALS['__wp_user_meta'][$user_id] ?? [];
        if ($key === '') {
            return $meta;
        }
        if (!array_key_exists($key, $meta)) {
            return $single ? '' : [];
        }
        return $single ? $meta[$key] : [$meta[$key]];
    }
}

if (!function_exists('update_user_meta')) {
    function update_user_meta(int $user_id, string $meta_key, mixed $meta_value): bool
    {
        if (!isset($GLOBALS['__wp_user_meta'][$user_id]) || !is_array($GLOBALS['__wp_user_meta'][$user_id])) {
            $GLOBALS['__wp_user_meta'][$user_id] = [];
        }
        $GLOBALS['__wp_user_meta'][$user_id][$meta_key] = $meta_value;
        return true;
    }
}

if (!function_exists('delete_user_meta')) {
    function delete_user_meta(int $user_id, string $meta_key): bool
    {
        unset($GLOBALS['__wp_user_meta'][$user_id][$meta_key]);
        return true;
    }
}

if (!function_exists('delete_post_meta_by_key')) {
    function delete_post_meta_by_key(string $post_meta_key): bool
    {
        foreach (($GLOBALS['__wp_post_meta'] ?? []) as $pid => $meta) {
            if (is_array($meta) && array_key_exists($post_meta_key, $meta)) {
                unset($GLOBALS['__wp_post_meta'][$pid][$post_meta_key]);
            }
        }
        return true;
    }
}

if (!function_exists('delete_metadata')) {
    function delete_metadata(string $meta_type, int $object_id, string $meta_key, mixed $meta_value = '', bool $delete_all = false): bool
    {
        unset($meta_value);
        if ($meta_type === 'user') {
            if ($delete_all) {
                foreach (($GLOBALS['__wp_user_meta'] ?? []) as $uid => $meta) {
                    if (is_array($meta)) {
                        unset($GLOBALS['__wp_user_meta'][$uid][$meta_key]);
                    }
                }
                return true;
            }
            unset($GLOBALS['__wp_user_meta'][$object_id][$meta_key]);
            return true;
        }
        if ($meta_type === 'post') {
            if ($delete_all) {
                return delete_post_meta_by_key($meta_key);
            }
            unset($GLOBALS['__wp_post_meta'][$object_id][$meta_key]);
            return true;
        }
        return false;
    }
}

if (!function_exists('get_transient')) {
    function get_transient(string $transient): mixed
    {
        return array_key_exists($transient, $GLOBALS['__wp_transients'] ?? [])
            ? $GLOBALS['__wp_transients'][$transient]
            : false;
    }
}

if (!function_exists('set_transient')) {
    function set_transient(string $transient, mixed $value, int $expiration = 0): bool
    {
        unset($expiration);
        $GLOBALS['__wp_transients'][$transient] = $value;
        return true;
    }
}

if (!function_exists('delete_transient')) {
    function delete_transient(string $transient): bool
    {
        unset($GLOBALS['__wp_transients'][$transient]);
        return true;
    }
}

if (!function_exists('wp_verify_nonce')) {
    function wp_verify_nonce(string $nonce, string|int $action = -1): int|false
    {
        if (isset($GLOBALS['__wp_verify_nonce'])) {
            if (is_callable($GLOBALS['__wp_verify_nonce'])) {
                return ($GLOBALS['__wp_verify_nonce'])($nonce, $action);
            }
            return $GLOBALS['__wp_verify_nonce'] ? 1 : false;
        }
        return ($nonce === 'test-nonce' || $nonce === 'nonce_' . $action) ? 1 : false;
    }
}

if (!function_exists('wp_safe_redirect')) {
    function wp_safe_redirect(string $location, int $status = 302): bool
    {
        $GLOBALS['__wp_last_redirect'] = ['location' => $location, 'status' => $status];
        return true;
    }
}

if (!function_exists('plugins_url')) {
    function plugins_url(string $path = '', string $plugin = ''): string
    {
        $dir = $plugin !== '' ? basename(dirname($plugin)) : 'oxygen-html-converter';
        return 'http://example.test/wp-content/plugins/' . $dir . '/' . ltrim($path, '/');
    }
}

if (!function_exists('sanitize_key')) {
    function sanitize_key(string $key): string
    {
        return (string) preg_replace('/[^a-z0-9_\-]/', '', strtolower($key));
    }
}

if (!function_exists('is_multisite')) {
    function is_multisite(): bool
    {
        return (bool) ($GLOBALS['__wp_is_multisite'] ?? false);
    }
}

if (!function_exists('get_posts')) {
    /**
     * @param array<string, mixed>|null $args
     * @return list<WP_Post>
     */
    function get_posts(?array $args = null): array
    {
        $args = is_array($args) ? $args : [];
        $types = isset($args['post_type']) ? (array) $args['post_type'] : ['post'];
        $statuses = isset($args['post_status']) ? (array) $args['post_status'] : ['publish'];
        $search = isset($args['s']) && is_string($args['s']) ? strtolower(trim($args['s'])) : '';
        $limit = isset($args['posts_per_page']) ? (int) $args['posts_per_page'] : 20;

        $matched = [];
        foreach (($GLOBALS['__wp_posts'] ?? []) as $post) {
            if (!($post instanceof WP_Post)) {
                continue;
            }
            if (!in_array('any', $types, true) && !in_array($post->post_type, $types, true)) {
                continue;
            }
            if (!in_array('any', $statuses, true) && !in_array($post->post_status, $statuses, true)) {
                continue;
            }
            if ($search !== '' && !str_contains(strtolower($post->post_title), $search)) {
                continue;
            }
            $matched[] = $post;
        }

        if ($limit > 0 && count($matched) > $limit) {
            return array_slice($matched, 0, $limit);
        }

        return $matched;
    }
}

if (!function_exists('wp_upload_dir')) {
    /**
     * @return array<string, mixed>
     */
    function wp_upload_dir(): array
    {
        return [
            'basedir' => is_string($GLOBALS['__wp_upload_basedir'] ?? null) ? $GLOBALS['__wp_upload_basedir'] : '',
            'baseurl' => 'http://example.test/wp-content/uploads',
        ];
    }
}
