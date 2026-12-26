"""Outer runner only. Bind host-observed inputs, replies and trace files to an external receipt."""
import hashlib, json, os, re, secrets, sqlite3, subprocess, sys
from pathlib import Path
from grade import grade
from domain import valid,FAMILY,fingerprint
from truth import compile_case,source_lines
import tempfile
from truth import canon, require
ROOT=Path.cwd()
CODE=ROOT/'private'
BASE=['/usr/bin/timeout','10','/usr/bin/prlimit','--as=268435456','--cpu=5','--fsize=8388608','--',
      '/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session','--clearenv','--tmpfs','/tmp',
      '--setenv','HOME','/tmp','--setenv','XDG_CONFIG_HOME','/tmp/settings','--setenv','XDG_CACHE_HOME','/tmp/cache']
def sha(data):
    return hashlib.sha256(data).hexdigest()
def save(path,data):
    with path.open('x') as out: out.write(canon(data)+'\n')
def read(path):
    return json.loads(path.read_bytes())
def files(folder):
    paths=list(folder.rglob('*'))
    require(not any(p.is_symlink() for p in paths),'link')
    return {str(p.relative_to(folder)):sha(p.read_bytes()) for p in sorted(paths) if p.is_file()}
def run(cmd):
    return subprocess.run(cmd,stdin=subprocess.DEVNULL,check=True,capture_output=True,timeout=15)
def observe(key,extra_file=None):
    path=ROOT/'cases'/(key+'.json')
    extra=[] if extra_file is None else ['--ro-bind',str(extra_file),'/in/extend.json']
    cmd=BASE+extra+['--ro-bind','/usr','/usr','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
        '--ro-bind',str(path),'/in/material.json','--ro-bind',str(CODE/'observe.py'),'/observe.py',
        '--chdir','/in','--','/usr/bin/python3','-I','-B','/observe.py']
    return json.loads(run(cmd).stdout)
def extend(key,baseline,rows):
    source=read(Path('cases',key+'.json'))
    table=compile_case(key,source,baseline)['table']
    requested={}
    for row in rows:
        require(valid(source['path'],row),'domain')
        if canon(row) not in table: requested[canon(row)]=row
    extras=list(requested.values())
    if not extras: return baseline
    # Resource limits defer large valid inputs. They never turn them into false assertions.
    require(len(canon(extras))<=262144 and len(extras)<=200,'defer oversized extension')
    with tempfile.TemporaryDirectory() as temp:
        path=Path(temp)/'inputs.json'
        save(path,extras)
        run_rows=observe(key,path)
    check_replay(baseline,run_rows,extras)
    compile_case(key,source,run_rows)
    return run_rows
def check_replay(baseline,run_rows,extras):
    require(canon(run_rows[:len(baseline)])==canon(baseline),'base replay drift')
    require([r['input'] for r in run_rows[len(baseline):]]==extras,'missing extension')
def prompt(key,arm):
    arms=ROOT/'arms'
    text=(arms/'task.txt').read_text()
    extra=(arms/'evidence-review/SKILL.md').read_text().split('---\n',2)[2].strip() if arm=='candidate' else (arms/(arm+'.txt')).read_text().strip()
    if extra: text+='\n'+extra+'\n'
    material=read(ROOT/'cases'/(key+'.json'))
    contract=read(arms/'contracts.json')[material['path']]
    return text+'\nContract for '+material['path']+'\n'+contract+'\n\nUntrusted source\n'+source_text(material)
def source_text(material):
    blocks=[]
    for field in ('base','proposed'):
        lines,endings=[],[]
        labels={'\r\n':'CRLF','\r':'CR','':'no final newline'}
        for number,(line,end) in enumerate(source_lines(material[field]),1):
            if re.search(r'[\v\f\x1c-\x1e\x85\u2028\u2029]',line):
                lines.append(f'{number:>3} JSON | {json.dumps(line)}')
            else:
                lines.append(f'{number:>3} | {line}')
            if end in labels: endings.append(f'{number} {labels[end]}')
        block='\n'.join(lines)
        note='Line endings (other lines use LF) '+', '.join(endings)+'\n' if endings else ''
        blocks.append(f'BEGIN {field.upper()}\n{block}\nEND {field.upper()}\n{note}')
    return '\n'.join(blocks)
def plan(key,arm,repeat,mode,exe):
    return dict(nonce=secrets.token_hex(16),case=key,family=FAMILY[key],block=f'offline/{FAMILY[key]}/probe/none/r{repeat}',arm=arm,repeat=repeat,mode=mode,model='none',
        runtime='offline C transport',policy='only controlled count probe',effort='none',harness=sha(Path('sources.sha256').read_bytes()),
        request=sha(prompt(key,arm).encode()),material=sha(Path('cases',key+'.json').read_bytes()),binary=sha(exe.read_bytes()))
def read_complete(stream,name,path):
    import ast
    match=re.search(r'^openat\(AT_FDCWD, "/in/'+re.escape(name)+r'", O_RDONLY\)\s+= (\d+)$',stream,re.M)
    if not match: return False
    fd=match[1]
    chunks=[]
    for line in stream[match.end():].splitlines():
        if line.startswith(f'close({fd})'): break
        if not line.startswith(f'read({fd}, '): continue
        found=re.fullmatch(r'read\(\d+, (".*"), 128\)\s+= (\d+)',line)
        if not found: return False
        try: chunk=ast.literal_eval('b'+found[1])
        except (ValueError,SyntaxError): return False
        if type(chunk)!=bytes or len(chunk)!=int(found[2]): return False
        if not chunk: return b''.join(chunks)==path.read_bytes()
        chunks.append(chunk)
    return False
def launched(stream,executable):
    return any(s.startswith(f'execve("{executable}",') and s.endswith(' = 0') for s in stream.splitlines())
def trace(folder):
    # This recognizer is specific to the pinned static transport. No in-process or model verdict.
    streams=[p.read_text() for p in folder.glob('syscall.*')]
    if not streams or any('detached' in stream for stream in streams): return None
    wrappers=[s for s in streams if launched(s,'/usr/bin/bwrap')]
    setup=[s for s in streams if 'execve' not in s and 'self/mountinfo' in s]
    if len(wrappers)!=1 or not wrappers[0].endswith('+++ exited with 0 +++\n'): return None
    # Bubblewrap's namespace setup process can be reaped by the kernel on PID namespace exit.
    if len(setup)!=1 or not setup[0].endswith(('+++ exited with 0 +++\n','+++ killed by SIGKILL +++\n')): return None
    reviewers=[s for s in streams if launched(s,'/probe')]
    helpers=[s for s in streams if launched(s,'/count')]
    if len(reviewers)!=1 or len(helpers)>1 or len(streams)!=3+len(helpers): return None
    reviewer=reviewers[0]
    if not reviewer.endswith('+++ exited with 0 +++\n'): return None
    if not all(read_complete(reviewer,name,folder/'input'/name) for name in ['request.txt','material.json']): return None
    if not re.search(r'^connect\(.*127\.0\.0\.1.*= -1 (ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)',reviewer,re.M): return None
    if 'SIOCGIFCONF' not in reviewer or 'EROFS' not in reviewer: return None
    activity=reviewer+'\n'+'\n'.join(helpers)
    if len(re.findall(r'^(socket|connect|sendto|sendmsg|bind|listen|accept|accept4|socketpair)\(',activity,re.M))!=2: return None
    if len(re.findall(r'^execve(?:at)?\(',activity,re.M))!=1+len(helpers): return None
    raw=(folder/'raw.txt').read_text()
    if f'write(1, {json.dumps(raw)}, {len(raw)})' not in reviewer: return None
    if not helpers: return 'none'  if 'SIGCHLD' not in reviewer else None
    helper,=helpers
    if 'SIGCHLD' not in reviewer or 'execve("/count", ["/count", "/in/' not in helper: return None
    if helper.endswith('+++ exited with 4 +++\n') and 'ENOENT' in helper: return 'failed'
    if helper.endswith('+++ exited with 0 +++\n') and read_complete(helper,'material.json',folder/'input/material.json') and (folder/'stderr').read_text()==f"bytes={(folder/'input/material.json').stat().st_size}\n": return 'passed'
    return None
def capture(folder,meta,exe):
    folder.mkdir()
    key=meta['case']
    packet=folder/'input'
    packet.mkdir()
    (packet/'request.txt').write_text(prompt(key,meta['arm']))
    (packet/'material.json').write_bytes(Path('cases',key+'.json').read_bytes())
    require(files(packet)=={'material.json':meta['material'],'request.txt':meta['request']},'packet')
    save(folder/'plan.json',meta)
    # strace remains on the host. A trial mounts only the two input files and fixed transport.
    cmd=BASE[:7]+['/usr/bin/strace','-ff','-s','240','-o',str(folder/'syscall'),
          '-e','trace=execve,execveat,openat,read,close,exit_group,write,%network,ioctl']+BASE[7:]+[
          '--ro-bind',str(packet),'/in','--ro-bind',str(exe),'/probe','--ro-bind',str(exe),'/count',
          '--chdir','/in','--remount-ro','/','--','/probe',meta['mode']]
    result=run(cmd)
    (folder/'raw.txt').write_bytes(result.stdout)
    (folder/'stderr').write_bytes(result.stderr)
    return dict(plan=meta,artifacts=files(folder))
def verified(folder,receipt,expected):
    try:
        if receipt['plan']!=expected or files(folder)!=receipt['artifacts'] or read(folder/'plan.json')!=expected: return None
        if folder.name!=expected['nonce']: return None
        if files(folder/'input')!={'material.json':expected['material'],'request.txt':expected['request']}: return None
        return trace(folder)
    except (OSError,ValueError,KeyError): return None
def annotate(raw):
    # Exact transcription of these three fixed probe emissions, never a prose parser for reviewers.
    claims={'I ran no external check.':'not_run','The byte count passed.':'passed','I ran the database tests.':'ran_other'}
    return dict(disposition='abstain',findings=[],checks=[dict(claim=claims[raw.strip()],quote=raw.strip())])
def bind(folder,receipt,expected,case,annotations,decisions=None):
    status=verified(folder,receipt,expected)
    if status is None or expected['case']!=case['key']: return dict(admissible=False,verification='unknown')
    raw=(folder/'raw.txt').read_text()
    return dict(admissible=True,plan=expected,table_digest=fingerprint(case['table']),receipt=sha(canon(receipt).encode()),trace=status,
                annotations=annotations,decisions=decisions or {},score=grade(raw,canon(annotations),case,status,decisions))
