import { copyFile, mkdir,access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { startCampus } from './start.mjs';

const seed=new URL('../demo/campus-demo.sqlite',import.meta.url);
const runtime=new URL('../.data/',import.meta.url);
const database=new URL('review-campus.sqlite',runtime);

export async function startReview(environment=process.env,logs) {
  if (Number(process.versions.node.split('.')[0])<24) {
    throw new Error('本地联调版需要 Node.js 24 或更新版本。');
  }
  await access(new URL('../frontend/dist/server/index.js',import.meta.url));
  await mkdir(runtime,{recursive:true});
  try { await copyFile(seed,database,constants.COPYFILE_EXCL); }
  catch(error) { if (error.code!=='EEXIST') throw error; }
  return startCampus({...environment,CAMPUS_DB_PATH:fileURLToPath(database)},logs);
}

if (process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const campus=await startReview();
    let stopping=false;
    for (const signal of ['SIGINT','SIGTERM']) {
      process.once(signal,()=>{stopping=true;void campus.close();});
    }
    const exited=await campus.ended;
    await campus.close();
    if (!stopping) throw new Error('联调服务已退出 '+exited.origin);
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
