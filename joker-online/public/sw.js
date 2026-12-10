/* prasiaanibet — სერვის-ვორკერი: საჭიროა, რომ ტელეფონმა საიტი „აპად“ დააყენოს.
   ფაილებს არ ინახავს (ყოველთვის ახალი ვერსია იტვირთება); ინტერნეტის გარეშე
   მხოლოდ მოკლე შეტყობინებას აჩვენებს. */
const OFFLINE_HTML = '<!doctype html><html lang="ka"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>prasiaanibet</title></head>'
  + '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#020a28;color:#eef3ef;font-family:system-ui,sans-serif;text-align:center;padding:24px">'
  + '<div><div style="font-size:48px">🃏</div><h2>ინტერნეტი არ არის</h2><p style="color:#9db0e8">შეამოწმე კავშირი და სცადე თავიდან.</p>'
  + '<button onclick="location.reload()" style="margin-top:8px;padding:12px 22px;border-radius:12px;border:0;background:#1e88e5;color:#fff;font-size:16px">თავიდან ცდა</button></div></body></html>';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // დანარჩენი პირდაპირ ქსელიდან
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
