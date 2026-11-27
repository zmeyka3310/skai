import { createServer } from 'node:http';

createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://dsh');
  if (req.method === 'GET' && pathname === '/history' && /^[0-9]+$/.test(searchParams.get('uid') ?? '')) {
    // An empty protobuf message decodes as an empty DshHistory.
    res.writeHead(200, { 'Content-Type': 'application/x-protobuf' }).end();
    return;
  }
  // Do not invent a sendMessage reply contract for the mock.
  res.writeHead(pathname === '/sendMessage' ? 501 : 404).end();
}).listen(4000, '0.0.0.0');
