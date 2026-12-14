import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Remove internal documentation README.md files copied from public/audio/ into
 * dist/client/audio/ during production builds, without touching source files in public/audio/.
 */
function stripDistAudioReadmes(): Plugin {
  let resolvedOutDir = path.resolve(process.cwd(), 'dist/client');

  function removeReadmesRecursively(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        removeReadmesRecursively(fullPath);
      } else if (entry.isFile() && /^readme\.md$/i.test(entry.name)) {
        fs.unlinkSync(fullPath);
      }
    }
  }

  return {
    name: 'strip-dist-audio-readmes',
    apply: 'build',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      removeReadmesRecursively(path.join(resolvedOutDir, 'audio'));
    }
  };
}

export default defineConfig({
  root: '.',
  plugins: [stripDistAudioReadmes()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three-vendor';
          }
        }
      }
    }
  },
  server: {
    proxy: {
      '/ws': {
        target: 'ws://localhost:3000',
        ws: true
      },
      '/api': {
        target: 'http://localhost:3000'
      }
    }
  }
});
