navigator.sendBeacon?.('/api/v1/e', new Blob([JSON.stringify({ n: 'method_open' })], { type: 'application/json' }));
