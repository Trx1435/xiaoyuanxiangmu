import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createCampus } from './src/campus.mjs';

const read = (relative) => readFile(new URL(relative,import.meta.url),'utf8');
const output = (name) => new URL('./dist/'+name,import.meta.url);
await mkdir(output(''),{recursive:true});
const [template,css,scripts] = await Promise.all([
  read('./src/page.html'),
  Promise.all([read('./src/style.css'),read('./src/workspace.css')]).then(parts=>parts.join('\n')),
  build({entryPoints:[new URL('./src/app.mjs',import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/,'')],
    bundle:true, write:false, minify:true, format:'iife', platform:'browser',
    target:['es2022'], legalComments:'inline'}),
]);
const html = template
  .replace('/* CAMPUS_CSS */',()=>css)
  .replace('/* CAMPUS_JS */',()=>scripts.outputFiles[0].text.replaceAll(/<\/script/gi,'<\\/script'));
await writeFile(output('index.html'),html);

// GLTFExporter uses FileReader when it assembles the final binary GLB.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};
const { root } = createCampus();
const glb = Buffer.from(await new GLTFExporter().parseAsync(root,{binary:true}));
if (glb.readUInt32LE(0)!==0x46546c67 || glb.length!==glb.readUInt32LE(8)) throw Error('Invalid GLB');
const json = JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
if (json.nodes.length<50 || !json.nodes.some(node=>node.name==='明志楼')) throw Error('Incomplete campus model');
await writeFile(output('kewen-campus.glb'),glb);
console.log(`GLB · ${json.nodes.length} nodes · ${json.meshes.length} meshes · ${(glb.length/1024**2).toFixed(2)} MiB`);

await mkdir(output('server/'),{recursive:true});
const campusHtml = gzipSync(html,{level:9}).toString('base64');
const campusModel = gzipSync(glb,{level:9}).toString('base64');
await build({
  entryPoints:[fileURLToPath(new URL('./src/worker.mjs',import.meta.url))],
  outfile:fileURLToPath(output('server/index.js')),
  bundle:true, format:'esm', platform:'browser', minify:true, target:['es2022'],
  plugins:[{
    name:'compressed-maps',
    setup(compiler) {
      compiler.onResolve({filter:/worker-assets\.mjs$/},()=>({path:'assets',namespace:'campus'}));
      compiler.onLoad({filter:/.*/,namespace:'campus'},()=>({
        contents:`export const campusHtml = "${campusHtml}"; export const campusModel = "${campusModel}";`
      }));
    },
  }],
});
