"""Always create a fresh attempt. No reuse of an old pass after a preflight or child failure."""
import hashlib, json, os, platform, secrets, sqlite3, subprocess, sys, tempfile, time, traceback
from pathlib import Path
ROOT=Path.cwd()
def digest(file): return hashlib.sha256(file.read_bytes()).hexdigest()
def manifest(directory,excluded):
    paths=[p for p in directory.rglob('*') if p.relative_to(directory).parts[0] not in excluded]
    if any(p.is_symlink() for p in paths): raise ValueError('link')
    return ''.join(f'{digest(p)}  {p.relative_to(directory)}\n' for p in sorted(paths) if p.is_file())
def preflight():
    original=(ROOT.parent/'pinned.sha256').read_text().split()[0]
    if digest(Path('sources.sha256'))!=original: raise ValueError('source manifest digest')
    if manifest(ROOT,{'runs','sources.sha256'})!=Path('sources.sha256').read_text(): raise ValueError('source drift')
    return original
def main():
    if (ROOT/'runs').is_symlink(): raise ValueError('invalid runs root')
    (ROOT/'runs').mkdir(exist_ok=True)
    out=Path(tempfile.mkdtemp(prefix=str(time.time_ns())+'-',dir=ROOT/'runs'))
    print(out,flush=True)
    status=dict(state='started',attempt=out.name,start=time.time_ns())
    def write():
        temp=out/'.pending'
        temp.write_text(json.dumps(status,sort_keys=True)+'\n')
        temp.replace(out/'status.json')
    write()
    code=1
    try:
        if len(sys.argv)!=1: raise ValueError('replay accepts no arguments')
        status['inputs']=preflight()
        (out/'sources.sha256').write_bytes(Path('sources.sha256').read_bytes())
        status['environment']=dict(python=sys.version,sqlite=sqlite3.sqlite_version,kernel=platform.release(),
            binaries={s:digest(Path('/usr/bin',s)) for s in ['python3','gcc','strace','bwrap','prlimit','timeout','sh']})
        env={'LANG':'C.UTF-8','PATH':'/usr/bin:/bin'}
        for name in ['HOME','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME','XDG_STATE_HOME','XDG_DATA_HOME','CLAUDE_CONFIG_DIR','CODEX_HOME','GEMINI_CLI_HOME']:
            path=out/'environment'/name
            path.mkdir(parents=True)
            env[name]=str(path)
        with (out/'replay.log').open('xb') as log:
            completed=subprocess.run(['/usr/bin/python3','-I','-B','private/main.py',str(out)],stdin=subprocess.DEVNULL,
                env=env,stdout=log,stderr=subprocess.STDOUT,timeout=100)
        if completed.returncode: raise ValueError('control failure, see replay.log')
        if preflight()!=status['inputs']: raise ValueError('inputs changed')
        summary=json.loads((out/'summary.json').read_bytes())
        if summary['failed'] or summary['passed']!=summary['total'] or not summary['total']: raise ValueError('incomplete controls')
        code=0
    except BaseException as exc:
        status['reason']=str(exc)
        (out/'error.log').write_text(traceback.format_exc())
    finally:
        status.update(state='passed' if code==0 else 'failed',end=time.time_ns(),exit=code)
        write()
        (out/'results.sha256').write_text(manifest(out,{'results.sha256'}))
        print(status['state'],status.get('reason',''),digest(out/'results.sha256'),flush=True)
    return code
if __name__=='__main__': sys.exit(main())
