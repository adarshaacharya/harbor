import { crc32 } from 'node:zlib'

/**
 * The website chat as a WordPress plugin (works on WooCommerce shops too): the owner uploads the zip in Plugins →
 * Add New → Upload and activates it, with no code to paste. The shop's chat key and this install's address are
 * written into it, so there is nothing to set up.
 */
export function wordpressPlugin(origin: string, key: string) {
  const php = `<?php
/**
 * Plugin Name: Shop chat
 * Description: Adds your shop's chat bubble to every page. The AI answers and takes orders in the inbox.
 * Version: 1.0.0
 * Requires at least: 5.2
 */
if (!defined('ABSPATH')) exit;

add_action('wp_enqueue_scripts', function () {
  wp_enqueue_script('shop-chat', ${phpString(`${origin}/widget.js`)}, array(), null, array('in_footer' => true, 'strategy' => 'async'));
});

add_filter('script_loader_tag', function ($tag, $handle) {
  if ($handle !== 'shop-chat') return $tag;
  return str_replace(' src=', ' data-key=${phpString(key).replace(/'/g, '"')} src=', $tag);
}, 10, 2);
`
  return zip([{ name: 'shop-chat/shop-chat.php', data: Buffer.from(php, 'utf8') }])
}

/** A PHP single-quoted string: only \\ and ' need escaping. */
const phpString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** A zip with files stored as they are (no compression): small files, and nothing to add to install. */
function zip(files: { name: string; data: Buffer }[]) {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const crc = crc32(file.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt32LE(0, 10) // time and date
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(file.data.length, 18)
    local.writeUInt32LE(file.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, file.data)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4) // made by
    entry.writeUInt16LE(20, 6) // needed
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(0, 10)
    entry.writeUInt32LE(0, 12)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(file.data.length, 20)
    entry.writeUInt32LE(file.data.length, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, name)
    offset += local.length + name.length + file.data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dir, end])
}
