import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const destination=new URL('../../frontend/dist/model-review/',import.meta.url);
await mkdir(destination,{recursive:true});
for (const filename of ['public-proxy','private-bridge']) {
  await build({
    entryPoints:[fileURLToPath(new URL('./'+filename+'.mjs',import.meta.url))],
    outfile:fileURLToPath(new URL(filename+'.mjs',destination)),
    bundle:true,format:'esm',platform:'browser',minify:true,target:'es2022',
  });
}
