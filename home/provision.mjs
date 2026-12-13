import {Client} from 'ssh2';
import {lookup} from 'node:dns/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const file=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const check=`import socket,time
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(16)
    s.connect('/run/bobby-home.sock')
    s.sendall(f'check {time.time()}\\n'.encode())
    print(s.recv(64).decode().strip())`;

// Install an isolated socket service over the parent SSH connection. Neither
// the sudo password nor the OAuth grant is interpolated into a shell command.
export async function provision(ssh,pin,config,same){
  if(!ssh?.password || !ssh.host || !ssh.username) throw Error('Check the Pi SSH settings in the local vault.');
  const {address}=await lookup(ssh.host,{family:4});
  const encoded=Buffer.from(file('install.py')).toString('base64');
  const program=`print("ready",flush=True);exec(__import__("base64").b64decode("${encoded}"))`;
  const payload=config?{config,script:file('controller.py')}:{remove:true};
  return new Promise((resolve,reject)=>{
    const c=new Client();
    let fingerprint;
    const timeout=setTimeout(()=>fail('Pi setup timed out. Check the connection and retry.'),45000);
    function finish(result){clearTimeout(timeout);c.end();resolve(result);}
    function fail(message){clearTimeout(timeout);c.end();reject(Error(message));}
    function verify(){
      c.exec("python3 -I - <<'PY'\n"+check+"\nPY",(err,stream)=>{
        if(err) return fail('Unable to verify the Pi service.');
        let output='';
        stream.on('data',b=>output+=b).on('close',code=>finish({pin:fingerprint,ready:code===0 && output.trim()==='ready'}));
      });
    }
    c.on('error',()=>fail('Check the paired Pi, its SSH credentials and host identity.'));
    c.on('ready',()=>{
      try{same();}catch{return fail('Unlock the parent controls again.');}
      c.exec(`sudo -k -S -p 'BobbyPassword:' /usr/bin/python3 -I -c '${program}'`,(err,stream)=>{
        if(err) return fail('Unable to connect to the installer.');
        stream.on('close',code=>{
          if(code!==0) return fail('Pi setup failed. Check sudo access and systemd.');
          if(config) verify(); else finish({pin:fingerprint,ready:false});
        });
        let sent=false, prompt='';
        stream.stderr.on('data',b=>{
          prompt+=b;
          if(!sent && prompt.includes('BobbyPassword:')){
            sent=true;
            stream.write(ssh.password+'\n');
          }
        });
        let output='';
        stream.on('data',b=>{
          output+=b;
          if(output.trim()==='ready' && !stream.writableEnded){
            try{same();}catch{return fail('Unlock the parent controls again.');}
            stream.end(JSON.stringify(payload));
          }
        });
      });
    });
    c.connect({host:address,username:ssh.username,password:ssh.password,readyTimeout:10000,
      algorithms:{serverHostKey:['ssh-ed25519']},hostVerifier:key=>{
        fingerprint=createHash('sha256').update(key).digest('hex');
        return fingerprint===pin;
      }});
  });
}

// First-use pairing. Read the server key without offering a password, then
// require an explicit parent choice before provisioning to that exact key.
export async function identity(ssh){
  if(!ssh?.host || !ssh.password) throw Error('Configure Pi SSH in the local vault first.');
  const {address}=await lookup(ssh.host,{family:4});
  return new Promise((resolve,reject)=>{
    const c=new Client();
    c.on('error',()=>reject(Error('Could not verify the Pi SSH identity.')));
    c.connect({host:address,username:ssh.username,readyTimeout:8000,
      algorithms:{serverHostKey:['ssh-ed25519']},hostVerifier:key=>{
        resolve({host:ssh.host,pin:createHash('sha256').update(key).digest('hex')});
        return false;
      }});
  });
}
