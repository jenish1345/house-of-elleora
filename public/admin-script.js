// Escape text before putting it into HTML (stops script injection via order/product fields)
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let products = [];
let editingId = null;

// Check for edit parameter in URL
window.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  const editId = urlParams.get('edit');
  if (editId) {
    // Wait for products to load, then edit
    setTimeout(() => {
      editProduct(editId);
      // Scroll to form
      document.getElementById('productForm').scrollIntoView({ behavior: 'smooth' });
    }, 500);
  }
});

// Load products
async function loadProducts() {
  try {
    const response = await authFetch('/api/products');
    products = await response.json();
    displayProducts();
  } catch (error) {
    console.error('Error loading products:', error);
  }
}

// Display products in admin panel
function displayProducts() {
  const container = document.getElementById('productsList');
  
  if (products.length === 0) {
    container.innerHTML = '<p class="no-products">No products yet. Add your first product above!</p>';
    return;
  }

  container.innerHTML = products.map(product => `
    <div class="product-item">
      <img src="${esc(product.image)}" alt="${esc(product.name)}" class="product-thumb">
      <div class="product-details">
        <h3>${esc(product.name)}</h3>
        <p class="category">${esc(product.category)}</p>
        <p class="price">₹${product.price}</p>
        <div class="stock-control">
          <p class="stock ${product.stock < 5 ? 'low-stock' : ''}">
            Stock: ${product.stock} ${product.stock < 5 ? '⚠️' : ''}
          </p>
          <div class="stock-buttons">
            <button class="btn-stock" onclick="adjustStock('${esc(product.id)}', -1)" title="Decrease stock">-</button>
            <button class="btn-stock" onclick="adjustStock('${esc(product.id)}', 1)" title="Increase stock">+</button>
          </div>
        </div>
      </div>
      <div class="product-actions">
        <button class="btn-edit" onclick="editProduct('${esc(product.id)}')">Edit</button>
        <button class="btn-delete" onclick="deleteProduct('${esc(product.id)}')">Delete</button>
      </div>
    </div>
  `).join('');
}

// Adjust stock quantity
async function adjustStock(id, change) {
  const product = products.find(p => p.id === id);
  if (!product) return;
  
  const newStock = Math.max(0, product.stock + change); // Don't go below 0
  
  try {
    const response = await authFetch(`/api/products?id=${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        ...product,
        stock: newStock
      })
    });

    if (response.ok) {
      loadProducts(); // Refresh the list
    } else {
      alert('Error updating stock');
    }
  } catch (error) {
    alert('Error updating stock: ' + error.message);
  }
}

// Turn any photo the browser can display into a JPEG (or PNG if it has
// transparency), max 1600px, so uploads never fail on odd MIME types
// (empty type, image/x-png, image/jpg...) or on large phone photos.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This file is not a supported image. Please use a JPG, PNG or WebP photo.'));
    img.src = src;
  });
}
function hasTransparency(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}
async function prepareImage(file, maxSide = 1600) {
  const original = await readAsDataURL(file);
  // Keep animated GIFs as they are (canvas would flatten them)
  if (file.type === 'image/gif') return original;
  const img = await loadImage(original);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  let out;
  if (hasTransparency(ctx, w, h)) {
    out = canvas.toDataURL('image/png');
  } else {
    // Fill white behind JPEG so nothing turns black
    const flat = document.createElement('canvas');
    flat.width = w; flat.height = h;
    const fctx = flat.getContext('2d');
    fctx.fillStyle = '#fff';
    fctx.fillRect(0, 0, w, h);
    fctx.drawImage(canvas, 0, 0);
    out = flat.toDataURL('image/jpeg', 0.88);
  }
  // Base64 is ~4/3 of the real size
  if (out.length * 0.75 > MAX_UPLOAD_BYTES) {
    if (out.startsWith('data:image/png') ) out = canvas.toDataURL('image/webp', 0.9);
    if (out.length * 0.75 > MAX_UPLOAD_BYTES) throw new Error('Image is too large even after resizing. Please use a smaller photo.');
  }
  return out;
}

// Handle form submission
document.getElementById('productForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  
  const name = document.getElementById('name').value;
  const category = document.getElementById('category').value;
  const price = document.getElementById('price').value;
  const stock = document.getElementById('stock').value;
  const description = document.getElementById('description').value;
  const imageFile = document.getElementById('image').files[0];
  
  let imageUrl = '/images/placeholder.jpg';
  
  // Upload image to Cloudinary if provided
  if (imageFile) {
    const submitBtn = document.querySelector('.btn-primary');
    const originalText = submitBtn.textContent;
    try {
      // Show loading message
      submitBtn.disabled = true;
      submitBtn.textContent = 'Uploading image...';
      
      // Generate unique product ID
      const productId = editingId || Date.now().toString();
      
      // Resize + re-encode in the browser so the server always gets a clean
      // JPEG/PNG under the size limit, whatever type the phone/browser reports
      const base64Image = await prepareImage(imageFile);
      
      // Upload to Cloudinary via backend function
      const uploadResponse = await authFetch('/api/upload-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          image: base64Image,
          productId: productId
        })
      });
      
      if (!uploadResponse.ok) {
        const errorData = await uploadResponse.json().catch(() => ({}));
        throw new Error(errorData.error || `Failed to upload image (HTTP ${uploadResponse.status})`);
      }
      
      const uploadData = await uploadResponse.json();
      imageUrl = uploadData.url;
      
      submitBtn.textContent = 'Saving product...';
    } catch (error) {
      alert('Error uploading image: ' + error.message);
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
      return;
    }
  } else if (editingId) {
    // If editing and no new image, keep the old image
    const product = products.find(p => p.id === editingId);
    if (product) {
      imageUrl = product.image;
    }
  }

  try {
    const productId = editingId || Date.now().toString();
    const url = editingId ? `/api/products?id=${editingId}` : '/api/products';
    const method = editingId ? 'PUT' : 'POST';
    
    const response = await authFetch(url, {
      method: method,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        id: productId,
        name,
        category,
        price: parseFloat(price),
        stock: parseInt(stock),
        description,
        image: imageUrl
      })
    });

    if (response.ok) {
      alert(editingId ? 'Product updated successfully!' : 'Product added successfully!');
      resetForm();
      loadProducts();
    } else {
      const error = await response.json();
      alert('Error: ' + (error.error || 'Failed to save product'));
    }
  } catch (error) {
    alert('Error saving product: ' + error.message);
    console.error('Error:', error);
  } finally {
    document.querySelector('.btn-primary').disabled = false;
    document.querySelector('.btn-primary').textContent = editingId ? 'Update Product' : 'Add Product';
  }
});

// Edit product
function editProduct(id) {
  const product = products.find(p => p.id === id);
  if (!product) return;

  editingId = id;
  document.getElementById('productId').value = id;
  document.getElementById('name').value = product.name;
  document.getElementById('category').value = product.category;
  document.getElementById('price').value = product.price;
  document.getElementById('stock').value = product.stock;
  document.getElementById('description').value = product.description;
  
  document.querySelector('.btn-primary').textContent = 'Update Product';
  document.getElementById('cancelBtn').style.display = 'inline-block';
  
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Delete product
async function deleteProduct(id) {
  if (!confirm('Are you sure you want to delete this product?')) return;

  try {
    const response = await authFetch(`/api/products?id=${id}`, {
      method: 'DELETE'
    });

    if (response.ok) {
      alert('Product deleted successfully!');
      loadProducts();
    } else {
      alert('Error deleting product');
    }
  } catch (error) {
    alert('Error deleting product: ' + error.message);
  }
}

// Reset form
function resetForm() {
  editingId = null;
  document.getElementById('productForm').reset();
  document.getElementById('productId').value = '';
  document.querySelector('.btn-primary').textContent = 'Add Product';
  document.getElementById('cancelBtn').style.display = 'none';
}

// Cancel button
document.getElementById('cancelBtn').addEventListener('click', resetForm);

// Initial load
if (isLoggedIn()) loadProducts();


// Load and display orders
async function loadOrders() {
  try {
    const response = await authFetch('/api/orders');
    const orders = await response.json();
    displayOrders(orders);
  } catch (error) {
    console.error('Error loading orders:', error);
  }
}

function displayOrders(orders) {
  const container = document.getElementById('ordersList');
  
  if (orders.length === 0) {
    container.innerHTML = '<p class="no-products">No orders yet.</p>';
    return;
  }

  // Sort by newest first
  orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  container.innerHTML = orders.map(order => `
    <div class="order-card">
      <div class="order-header">
        <div>
          <strong>Order #${esc(order.orderId)}</strong>
          <span class="order-date">${new Date(order.createdAt).toLocaleString()}</span>
        </div>
        <span class="order-status status-${order.status}">${order.status.toUpperCase()}</span>
      </div>
      <div class="order-body">
        <div class="order-customer">
          <h4>Customer Details</h4>
          <p><strong>${esc(order.customer.name)}</strong></p>
          <p>📞 ${esc(order.customer.phone)}</p>
          ${order.customer.email ? `<p>📧 ${esc(order.customer.email)}</p>` : ''}
        </div>
        <div class="order-address">
          <h4>Delivery Address</h4>
          <p>${esc(order.address.line1)}</p>
          ${order.address.line2 ? `<p>${esc(order.address.line2)}</p>` : ''}
          <p>${esc(order.address.city)}, ${esc(order.address.state)} - ${esc(order.address.pincode)}</p>
          ${order.address.landmark ? `<p>Landmark: ${esc(order.address.landmark)}</p>` : ''}
        </div>
        <div class="order-items">
          <h4>Items</h4>
          ${order.items.map(item => `
            <p>${esc(item.name)} x ${esc(item.quantity)} = ₹${esc((item.price * item.quantity).toFixed(2))}</p>
          `).join('')}
          <p class="order-total"><strong>Total: ₹${order.total.toFixed(2)}</strong></p>
        </div>
      </div>
      <div class="order-actions">
        <select onchange="updateOrderStatus('${esc(order.orderId)}', this.value)" class="status-select">
          <option value="pending" ${order.status === 'pending' ? 'selected' : ''}>Pending</option>
          <option value="confirmed" ${order.status === 'confirmed' ? 'selected' : ''}>Confirmed</option>
          <option value="shipped" ${order.status === 'shipped' ? 'selected' : ''}>Shipped</option>
          <option value="delivered" ${order.status === 'delivered' ? 'selected' : ''}>Delivered</option>
          <option value="cancelled" ${order.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
        </select>
      </div>
    </div>
  `).join('');
}

async function updateOrderStatus(orderId, status) {
  try {
    const response = await authFetch(`/api/orders?orderId=${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });

    if (response.ok) {
      alert('Order status updated!');
      loadOrders();
    }
  } catch (error) {
    alert('Error updating order status');
  }
}

// Load orders on page load
if (isLoggedIn()) loadOrders();

// Refresh orders every 30 seconds
setInterval(() => { if (isLoggedIn()) loadOrders(); }, 30000);


// Track last order count for notifications
let lastOrderCount = 0;

// Play notification sound
function playNotificationSound() {
  // Create a simple beep sound
  const audioContext = new (window.AudioContext || window.webkitAudioContext)();
  const oscillator = audioContext.createOscillator();
  const gainNode = audioContext.createGain();
  
  oscillator.connect(gainNode);
  gainNode.connect(audioContext.destination);
  
  oscillator.frequency.value = 800;
  oscillator.type = 'sine';
  
  gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
  gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);
  
  oscillator.start(audioContext.currentTime);
  oscillator.stop(audioContext.currentTime + 0.5);
}

// Enhanced order loading with notification
async function loadOrdersWithNotification() {
  try {
    const response = await authFetch('/api/orders');
    const orders = await response.json();
    
    // Check for new orders
    if (lastOrderCount > 0 && orders.length > lastOrderCount) {
      playNotificationSound();
      
      // Show browser notification if permitted
      if (Notification.permission === 'granted') {
        new Notification('🎉 New Order Received!', {
          body: `You have ${orders.length - lastOrderCount} new order(s)`,
          icon: '/logo.png'
        });
      }
    }
    
    lastOrderCount = orders.length;
    displayOrders(orders);
  } catch (error) {
    console.error('Error loading orders:', error);
  }
}

// Request notification permission
if (Notification.permission === 'default') {
  Notification.requestPermission();
}

// Replace the interval with notification-enabled version
setInterval(() => { if (isLoggedIn()) loadOrdersWithNotification(); }, 30000);

// Initial load with notification setup
if (isLoggedIn()) loadOrdersWithNotification();


