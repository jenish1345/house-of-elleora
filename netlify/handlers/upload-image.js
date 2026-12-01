const { isAdmin, unauthorized, JSON_HEADERS } = require('../lib/auth');
const { imageStore } = require('../lib/store');

const MAX_BYTES = 4 * 1024 * 1024;

// Work out the real image type from the file's first bytes. Browsers and
// phones often report the wrong MIME type (empty, image/x-png, image/jpg...),
// so the declared type is not trusted.
function detectType(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

exports.handler = async (event, context) => {
  const headers = JSON_HEADERS;

  if (!isAdmin(event)) return unauthorized();

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    const { image, productId } = JSON.parse(event.body || '{}');
    const match = typeof image === 'string' && image.match(/^data:[^;,]*(?:;[^;,]*)*;base64,([A-Za-z0-9+/=\s]+)$/);
    const bytes = match ? Buffer.from(match[1], 'base64') : null;
    const contentType = bytes && detectType(bytes);
    if (!contentType) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Only JPG, PNG, WebP or GIF images are allowed' }) };
    }

    if (bytes.length > MAX_BYTES) {
      return { statusCode: 413, headers, body: JSON.stringify({ error: 'Image is too large (max 4 MB)' }) };
    }

    // Unique key per upload so browsers never show an old cached photo
    const safeId = String(productId || 'new').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const key = `product-${safeId}-${Date.now()}`;
    await imageStore().set(key, bytes, { metadata: { contentType } });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, url: `/api/image?key=${key}` })
    };
  } catch (error) {
    console.error('Image upload error:', error);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Failed to upload image' }) };
  }
};
