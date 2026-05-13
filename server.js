const http = require('http');

const DEFAULT_PROXY_KEY = 'UmbrellaProxy2024!';
const REQUEST_TIMEOUT = 30000;
const PORT = process.env.PORT || 10000;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Key, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResponse(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders() });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    return res.end();
  }

  const PROXY_KEY = process.env.PROXY_KEY || DEFAULT_PROXY_KEY;

  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (!url.searchParams.get('url') && !url.searchParams.get('proxy_key')) {
      return jsonResponse(res, { status: 'ok', provider: 'render', timestamp: Date.now() });
    }

    const proxyKey = url.searchParams.get('proxy_key') || req.headers['x-proxy-key'];
    if (proxyKey !== PROXY_KEY) {
      return jsonResponse(res, { error: 'Unauthorized' }, 401);
    }

    const targetUrl = url.searchParams.get('url');
    if (!targetUrl) {
      return jsonResponse(res, { error: 'Missing url parameter' }, 400);
    }

    try { new URL(targetUrl); } catch {
      return jsonResponse(res, { error: 'Invalid target URL' }, 400);
    }

    const originIp = url.searchParams.get('origin_ip');

    const targetUrlObj = new URL(targetUrl);
    for (const [key, value] of url.searchParams.entries()) {
      if (key === 'url' || key === 'proxy_key' || key === 'origin_ip') continue;
      targetUrlObj.searchParams.set(key, value);
    }

    const fetchOptions = {
      method: req.method,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': '*/*',
      },
      redirect: 'follow',
    };

    if (req.method === 'POST' || req.method === 'PUT') {
      const contentType = req.headers['content-type'];
      if (contentType) fetchOptions.headers['Content-Type'] = contentType;
      const chunks = [];
      for await (const chunk of req) { chunks.push(chunk); }
      fetchOptions.body = Buffer.concat(chunks).toString();
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    fetchOptions.signal = controller.signal;

    let response;
    try {
      response = await fetch(targetUrlObj.toString(), fetchOptions);
      if (!response.ok && originIp && (response.status === 403 || response.status === 503)) {
        throw new Error(`Target blocked: HTTP ${response.status}`);
      }
    } catch (primaryErr) {
      if (originIp) {
        const originUrlObj = new URL(targetUrlObj.toString());
        fetchOptions.headers['Host'] = originUrlObj.hostname;
        originUrlObj.hostname = originIp;
        const controller2 = new AbortController();
        const timeoutId2 = setTimeout(() => controller2.abort(), REQUEST_TIMEOUT);
        fetchOptions.signal = controller2.signal;
        try {
          response = await fetch(originUrlObj.toString(), fetchOptions);
          clearTimeout(timeoutId2);
        } catch (_) {
          clearTimeout(timeoutId2);
          throw primaryErr;
        }
      } else {
        throw primaryErr;
      }
    }
    clearTimeout(timeoutId);

    const responseBody = await response.text();

    res.writeHead(response.status, {
      'Content-Type': response.headers.get('content-type') || 'application/json',
      'X-Proxied-By': 'UmbrellaRender/1.0',
      'X-Target-Status': String(response.status),
      ...corsHeaders(),
    });
    res.end(responseBody);

  } catch (err) {
    if (err.name === 'AbortError') {
      return jsonResponse(res, { error: 'Target timeout', timeout: REQUEST_TIMEOUT }, 504);
    }
    return jsonResponse(res, { error: 'Proxy error: ' + err.message }, 502);
  }
});

server.listen(PORT, () => {
  console.log(`UmbrellaRender Proxy running on port ${PORT}`);
});
