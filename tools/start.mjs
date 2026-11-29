import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('..',import.meta.url));

function portNumber(value) {
  const number=Number(value);
  if (!Number.isInteger(number)||number<1||number>65535) throw Error('端口必须是 1 到 65535 之间的整数。');
  return number;
}

export async function startCampus(environment = process.env, { stdout=process.stdout, stderr=process.stderr } = {}) {
  const frontPort=portNumber(environment.CAMPUS_PORT??4341);
  const adminPort=portNumber(environment.CAMPUS_ADMIN_PORT??4342);
  if (frontPort===adminPort) throw Error('前台和后台需要使用不同端口。');
  const front='http://127.0.0.1:'+frontPort;
  const admin='http://127.0.0.1:'+adminPort;
  const env={
    ...environment,CAMPUS_PORT:String(frontPort),CAMPUS_ADMIN_PORT:String(adminPort),
    CAMPUS_FRONTEND:front
  };
  const services=[];

  function start(entry,args,origin) {
    const child=spawn(process.execPath,[resolve(root,entry),...args],{
      cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']
    });
    const ended=new Promise(done=>{
      child.once('exit',(code,signal)=>done({code,signal,origin}));
      child.once('error',error=>done({code:1,error,origin}));
    });
    services.push({child,ended});
    child.stderr.on('data',chunk=>stderr?.write(chunk));
    return new Promise((done,fail)=>{
      let buffer='';
      const timer=setTimeout(()=>fail(Error('服务启动超时 '+origin)),16000);
      child.stdout.on('data',chunk=>{
        stdout?.write(chunk);
        buffer=(buffer+chunk.toString()).slice(-250);
        if (buffer.includes(origin+'/')) {
          clearTimeout(timer);
          done();
        }
      });
      ended.then(({error})=>{
        clearTimeout(timer);
        fail(error??Error('服务未能启动或已经退出 '+origin));
      });
    });
  }

  async function close() {
    for (const {child} of services) {
      if (child.pid&&child.exitCode===null&&child.signalCode===null) child.kill();
    }
    await Promise.all(services.map(service=>service.ended));
  }

  try {
    await start('frontend/tools/local-demo.mjs',['--local'],front);
    await start('admin/server.mjs',[],admin);
    return {front,admin,close,ended:Promise.race(services.map(service=>service.ended))};
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const campus=await startCampus();
    let stopping=false;
    for (const signal of ['SIGINT','SIGTERM']) {
      process.once(signal,()=>{stopping=true;void campus.close();});
    }
    const exited=await campus.ended;
    await campus.close();
    if (!stopping) {
      console.error('校园服务已退出 '+exited.origin);
      process.exitCode=1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
