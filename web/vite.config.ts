import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path('.'), '');
  const publishable = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (publishable) {
    let legacyRole: string | undefined;
    if (publishable.startsWith('eyJ')) {
      try { legacyRole = JSON.parse(Buffer.from(publishable.split('.')[1], 'base64url').toString()).role; }
      catch { throw new Error('Use a valid Supabase publishable or local anon key.'); }
    }
    if (!publishable.startsWith('sb_publishable_') && legacyRole !== 'anon') {
      throw new Error('Use a Supabase publishable or local anon key for the browser.');
    }
  }
  const upstream = new URL(env.HONEY_EDGE_BASE_URL || 'http://127.0.0.1:54321/functions/v1/api/v1');
  const gatewayPath = upstream.pathname.replace(/\/$/, '');
  const demo = mode === 'demo';
  return {
    base: demo ? './' : '/',
    ...(demo ? {
      build: { outDir: 'dist-demo', rollupOptions: { input: path('demo.html') } },
      define: { 'import.meta.env.VITE_DEMO_ONLY': '"1"' },
    } : {}),
    plugins: [react(), {
      name: 'direct-file-help',
      transformIndexHtml: {
        order: 'pre',
        handler: (html, context) => context.filename.endsWith('demo.html') ? html : ({
          html: html.replace(/<!-- direct-file-help:start -->[\s\S]*?<!-- direct-file-help:end -->/, ''),
          tags: [{ tag: 'script', attrs: { type: 'module', src: '/src/main.tsx' }, injectTo: 'body' }],
        }),
      },
    }],
    resolve: {
      alias: {
        '@contract': path('../supabase/functions/_shared/contracts.ts'),
        '@stats': path('../supabase/functions/_shared/stats.ts'),
      },
      dedupe: ['react', 'react-dom', 'zod'],
    },
    server: {
      fs: { allow: [path('.'), path('../supabase/functions/_shared')] },
      proxy: {
        '^/api/v1/': {
          target: upstream.origin,
          changeOrigin: true,
          rewrite: (url) => url.replace(/^\/api\/v1/, gatewayPath),
        },
      },
    },
  };
});
