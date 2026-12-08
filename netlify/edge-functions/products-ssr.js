// Puts the product list straight into the home page HTML (and product
// structured data), so Google and link previews see the products without
// running JavaScript. If anything fails, the normal page is returned unchanged.

const SITE = 'https://houseofelleora.netlify.app';

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const cdn = (url, width) =>
  typeof url === 'string' && url.includes('res.cloudinary.com') && url.includes('/upload/')
    ? url.replace('/upload/', `/upload/f_auto,q_auto,w_${width}/`)
    : url;

const absolute = (url) => (typeof url === 'string' && url.startsWith('/') ? SITE + url : url);

function card(p) {
  const stock = Number(p.stock) || 0;
  const name = String(p.name || '').trim();
  const stockText = stock === 0 ? 'Out of Stock' : stock < 5 ? `Only ${stock} left!` : `${stock} in stock`;
  return `
      <div class="product-card" data-product-id="${esc(p.id)}">
        ${stock > 0 && stock < 5 ? `<span class="badge badge-low-stock">Only ${stock} left!</span>` : ''}
        <div class="product-image-wrapper">
          <img src="${esc(cdn(p.image, 600))}" alt="${esc(name)} – ${esc(p.category)} | House of Elleora" class="product-image" loading="lazy" width="600" height="600">
        </div>
        <div class="product-info">
          <div class="product-category">${esc(p.category)}</div>
          <h3 class="product-name">${esc(name)}</h3>
          <p class="product-description">${esc(p.description)}</p>
          <div class="product-footer">
            <span class="product-price">₹${esc(p.price)}</span>
            <span class="product-stock ${stock < 5 ? 'low' : ''} ${stock === 0 ? 'out' : ''}">${stockText}</span>
          </div>
        </div>
      </div>`;
}

function itemList(products) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'House of Elleora accessories',
    numberOfItems: products.length,
    itemListElement: products.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'Product',
        name: String(p.name || '').trim(),
        image: absolute(cdn(p.image, 800)),
        description: String(p.description || '').trim() || `${String(p.name || '').trim()} – ${p.category} from House of Elleora`,
        category: p.category,
        sku: String(p.id),
        brand: { '@type': 'Brand', name: 'House of Elleora' },
        offers: {
          '@type': 'Offer',
          url: `${SITE}/#products`,
          price: Number(p.price),
          priceCurrency: 'INR',
          availability: Number(p.stock) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@id': `${SITE}/#organization` }
        }
      }
    }))
  };
  // "<" escaped so product text can never close the script tag
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export default async (request, context) => {
  const response = await context.next();
  const type = response.headers.get('content-type') || '';
  if (response.status !== 200 || !type.includes('text/html')) return response;

  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  const original = () => new Response(html, { status: 200, headers });

  try {
    const marker = '<div id="products" class="products-grid"></div>';
    if (!html.includes(marker)) return original();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(new URL('/api/products', request.url), { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return original();
    const products = await res.json();
    if (!Array.isArray(products) || products.length === 0) return original();

    const out = html
      .replace(marker, `<div id="products" class="products-grid">${products.map(card).join('')}\n    </div>`)
      .replace('</head>', `  ${itemList(products)}\n</head>`);
    return new Response(out, { status: 200, headers });
  } catch (err) {
    console.error('products-ssr:', err && err.message);
    return original();
  }
};

export const config = { path: ['/', '/index.html'] };
