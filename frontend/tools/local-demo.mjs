import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { todayAtCampus } from '../src/agent-core.mjs';
import worker from '../dist/server/index.js';

const runtime = new URL('../../.data/',import.meta.url);
await mkdir(runtime,{recursive:true});
const standalone=process.argv.includes('--local');
const databaseFile=process.env.CAMPUS_DB_PATH??fileURLToPath(new URL(standalone?'campus.sqlite':'demo.sqlite',runtime));
await mkdir(dirname(databaseFile),{recursive:true});
const db = new DatabaseSync(databaseFile);
db.exec('PRAGMA busy_timeout=5000;');
const migration = await readFile(new URL('../drizzle/0000_campus_records.sql',import.meta.url),'utf8');
db.exec(migration.replace(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi,'CREATE TABLE IF NOT EXISTS ').replace(/CREATE INDEX\s+(?!IF NOT EXISTS)/gi,'CREATE INDEX IF NOT EXISTS '));
if (!db.prepare('PRAGMA table_info(campus_records)').all().some(column=>column.name==='pin_json')) {
  db.exec(await readFile(new URL('../drizzle/0001_pickup_pin.sql',import.meta.url),'utf8'));
}
const trackerMigration=await readFile(new URL('../drizzle/0002_lost_tracker.sql',import.meta.url),'utf8');
db.exec(trackerMigration.replace(/CREATE TABLE\s+/gi,'CREATE TABLE IF NOT EXISTS ')
  .replace(/CREATE INDEX\s+/gi,'CREATE INDEX IF NOT EXISTS '));
const demoMigration=await readFile(new URL('../drizzle/0003_demo_lost_catalog.sql',import.meta.url),'utf8');
db.exec(demoMigration.replace('CREATE TABLE ','CREATE TABLE IF NOT EXISTS ').replace('INSERT INTO ','INSERT OR IGNORE INTO ')
  .replace('END;', 'ELSE pin_json END;'));
if (db.prepare('PRAGMA user_version').get().user_version<4) {
  const verification=await readFile(new URL('../drizzle/0004_campus_verification.sql',import.meta.url),'utf8');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('PRAGMA user_version').get().user_version<4) db.exec(verification+'\nPRAGMA user_version=4;');
    db.exec('COMMIT');
  }
  catch(error) {db.exec('ROLLBACK');throw error;}
}
if (db.prepare('PRAGMA user_version').get().user_version<5) {
  const migration=await readFile(new URL('../drizzle/0005_pickup_custody.sql',import.meta.url),'utf8');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('PRAGMA user_version').get().user_version<5) db.exec(migration+'\nPRAGMA user_version=5;');
    db.exec('COMMIT');
  } catch(error) {db.exec('ROLLBACK');throw error;}
}
if (db.prepare('PRAGMA user_version').get().user_version<6) {
  const migration=await readFile(new URL('../drizzle/0006_campus_operations.sql',import.meta.url),'utf8');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('PRAGMA user_version').get().user_version<6) db.exec(migration+'\nPRAGMA user_version=6;');
    db.exec('COMMIT');
  } catch(error) {db.exec('ROLLBACK');throw error;}
}
let adminToken=process.env.CAMPUS_ADMIN_SETUP_TOKEN;
if (standalone&&!adminToken&&!db.prepare("SELECT 1 FROM campus_accounts WHERE role='admin'").get()) {
  const tokenFile=new URL('admin-setup.token',runtime);
  try {await writeFile(tokenFile,randomBytes(24).toString('hex'),{mode:0o600,flag:'wx'});}
  catch(error) {if (error.code!=='EEXIST') throw error;}
  adminToken=(await readFile(tokenFile,'utf8')).trim();
}
if (!standalone) {
  db.prepare('INSERT OR IGNORE INTO campus_records (id,owner_id,kind,location_id,title,details,event_date,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('10000000-0000-4000-8000-000000000001','sample','found','c2','黑色无线耳机','参赛演示记录。二食堂出口旁拾获，带黑色充电盒。',todayAtCampus(),new Date().toISOString());
}
const DB = {prepare(sql){
  const statement=db.prepare(sql);
  const bind=(...args)=>{
    const execute=()=>({meta:{changes:statement.run(...args).changes}});
    return {all:async()=>({results:statement.all(...args)}),first:async()=>statement.get(...args),run:async()=>execute(),execute};
  };
  return {...bind(),bind};
},async batch(entries) {
  db.exec('BEGIN');
  try {
    const results=entries.map(entry=>entry.execute());
    db.exec('COMMIT');
    return results;
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}};
const port=Number(process.env.CAMPUS_PORT??4341);
const url='http://127.0.0.1:'+port;
const server=createServer(async (incoming,outgoing)=>{
  const body=[];
  try {
    let size=0;
    for await(const part of incoming) {
      size+=part.length;
      if (size>16_000) {outgoing.writeHead(413).end();return;}
      body.push(part);
    }
    const headers=new Headers(incoming.headers);
    headers.set('oai-authenticated-user-id',standalone?'local-campus':'local-demonstration');
    const response=await worker.fetch(new Request(url+incoming.url,{method:incoming.method,headers,...(body.length&&{body:Buffer.concat(body)})}),
      {DB,CAMPUS_LLM_BASE_URL:process.env.CAMPUS_LLM_BASE_URL,CAMPUS_LLM_MODEL:process.env.CAMPUS_LLM_MODEL,
        CAMPUS_LLM_API_KEY:process.env.CAMPUS_LLM_API_KEY,CAMPUS_ADMIN_SETUP_TOKEN:adminToken});
    outgoing.writeHead(response.status,Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(503).end('Campus demo could not respond.');
  }
});
server.listen(port,'127.0.0.1',()=>console.log('校园小助手 · '+url+'/'));
