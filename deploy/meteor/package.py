from pathlib import Path
import subprocess, hashlib, io, tarfile, gzip, os, json, sys

if not __debug__:
    sys.exit('Run without Python optimization to enable artifact verification.')
os.umask(0o077)
root = Path(__file__).resolve().parents[2]
os.chdir(root)
release = (root / 'web/src/app/meteor/release.json').read_bytes()
info = json.loads(release)
name = info['build']
subprocess.run(['node','deploy/meteor/release.mjs',name],check=True)
subprocess.run(['node','deploy/meteor/verify.mjs'],check=True,env={**os.environ,'VITE_METEOR_STABLE':'1'})
bundle = f'MeteorTodo-{name}-linux-amd64'
out = (root/'../releases').resolve()
binary = out/name/'opentodo'
archive = out/(bundle+'.tar.gz')
side = out/(archive.name+'.sha256')
def run(*args): return subprocess.check_output(args,text=True).strip()
head = run('git','rev-parse','HEAD')
assert not run('git','status','--porcelain')
assert run('git','branch','--show-current') == 'meteor/main'
assert not archive.exists() and not side.exists()
ts=int(run('git','show','-s','--format=%ct','HEAD'))
for program,sys,arch in [(binary,'linux','amd64'),(root/'bin'/name,'darwin','arm64')]:
    meta=run('go','version','-m',str(program))
    assert 'vcs.revision='+head in meta and 'vcs.modified=false' in meta and 'GOOS='+sys in meta and 'GOARCH='+arch in meta
payload=binary.read_bytes()
digest=hashlib.sha256(payload).hexdigest()
sums=(out/name/'SHA256SUMS').read_bytes()
assert sums.decode().split()==[digest,'opentodo']
assert gzip.decompress((out/name/'opentodo-linux-amd64.gz').read_bytes())==payload
files = {f'releases/{name}/opentodo':payload,f'releases/{name}/SHA256SUMS':sums}
files['release.json'] = release
for rel in ['deploy/meteor/'+p for p in ['README.md','compose.yaml','custom.yaml','personal.yaml','nginx.conf.tmpl']]+['LICENSE']:
    assert run('git','ls-files','--error-unmatch',rel) == rel
    files[rel]=(root/rel).read_bytes()
files['VERSION.txt']=(f'MeteorTodo {name}\nOpenTodo v1.21.1\nPlatform linux/amd64\nBranch meteor/main\nGit {head}\nStable {info["version"]} ({info["date"]})\nSource https://github.com/Meteor21c/OpenTodo/tree/{head}\nMeteor API login is opt-in and requires the matching provider release.\n').encode()
with open(archive,'xb') as raw, gzip.GzipFile(fileobj=raw,filename='',mode='wb',mtime=ts) as gz, tarfile.open(mode='w|',fileobj=gz,format=tarfile.USTAR_FORMAT) as t:
    for rel,data in files.items():
        info=tarfile.TarInfo(bundle+'/'+rel)
        info.uid=info.gid=0
        info.mode=0o555 if rel.endswith('/opentodo') else 0o444
        info.size=len(data);info.mtime=ts
        t.addfile(info,io.BytesIO(data))
with tarfile.open(archive,'r:gz') as t:
    assert t.getnames()==[bundle+'/'+rel for rel in files] and len(files)==10
    for member in t:
        rel=member.name.split('/',1)[1]
        assert member.isfile() and member.name.startswith(bundle+'/') and '..' not in Path(member.name).parts
        assert t.extractfile(member).read()==files[rel]
result=hashlib.sha256(archive.read_bytes()).hexdigest()
with side.open('x') as f: f.write(result+'  '+archive.name+'\n')
(out/name/'release.json').write_bytes(release)
print('Verified',len(files),'files against source and signed build;',archive.name,archive.stat().st_size,'bytes')
print('sha256',result)
