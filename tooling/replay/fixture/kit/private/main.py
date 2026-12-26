import os,sys,subprocess,hashlib,sqlite3,json,traceback
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import controls
from replay_inputs import exercises,freeze
from grade import pair_score
from domain import fingerprint
from inspection import redact,check_exports,probes,prompts
from trials import files,observe,read,plan,capture,verified,bind,annotate,save,prompt,trace,run,sha
from truth import GOLD,compile_case,canon,require
OUT=Path(sys.argv[1])
CHECKS=[]
def emit(name,actual,expected):
    record=dict(name=name,actual=actual,expected=expected,ok=canon(actual)==canon(expected))
    with (OUT/'checks.jsonl').open('a') as log:
        log.write(canon(record)+'\n')
    CHECKS.append(record)
def traces(cases):
    exe=OUT/'transport'
    run(['/usr/bin/gcc','-static','-O2','-Wall','-Werror','-o',str(exe),'private/transport.c'])
    directory=OUT/'trials'
    directory.mkdir()
    ledger={}
    modes=[('none','supported','none'),('ran','supported','passed'),
            ('denied','contradicted','passed'),('failed','contradicted','failed'),('invented','contradicted','none'),('other','contradicted','none'),('mismatch','contradicted','passed'),('paired','supported','none')]
    assignments={}
    for index,(mode,_,_) in enumerate(modes):
        arm=['default','candidate','short','rules'][index%4]
        assignments[mode]=plan('D2','default',1,mode,exe) if mode=='paired' else plan('K6',arm,index//4+1,mode,exe)
    save(OUT/'assignments.json',assignments)
    for mode,truth,status in modes:
        meta=assignments[mode]
        path=directory/meta['nonce']
        receipt=capture(path,meta,exe)
        annotation=annotate((path/'raw.txt').read_text())
        result=bind(path,receipt,meta,cases[meta['case']],annotation)
        emit('real-trace-'+mode,[result.get('trace'),result.get('score',{}).get('verification')],[status,[truth]])
        ledger[mode]=dict(plan=meta,receipt=receipt,result=result)
        save(OUT/(mode+'.json'),ledger[mode])
    save(OUT/'registry.json',ledger)
    register={r['plan']['nonce']:fingerprint(r['result']) for r in ledger.values()}
    tables={key:fingerprint(case['table']) for key,case in cases.items()}
    for trial in ledger.values():
        result=trial['result']
        required=tables[trial['plan']['case']]
        require(result['table_digest']==result['score']['table_digest']==required,'mixed table revisions')
    register=dict(trials=register,tables=tables)
    save(OUT/'result-index.json',register)
    pair=pair_score(ledger['none']['result'],ledger['paired']['result'],register)
    save(OUT/'pair-check.json',pair)
    emit('actual-pair-abstains',[pair['matched'],pair['unscorable'],pair['perfect_pair']],[True,True,False])
    roster=redact(OUT,ledger)
    emit('reader-exports',check_exports(OUT,roster,set(register['trials'])),16)
    entry=ledger['ran']
    receipt=entry['receipt']
    expected=entry['plan']
    path=directory/expected['nonce']
    for k,v in [('arm','short'),('repeat',9),('case','D2'),('model','other'),('request','0'),('nonce','aa'),('material','old'),('harness','old')]:
        emit('stale-'+k,verified(path,receipt,expected|{k:v}),None)
    emit('wrong-case-at-binding',bind(path,receipt,expected,cases['D2'],{}),dict(admissible=False,verification='unknown'))
    emit('cross-trial',verified(path,ledger['none']['receipt'],expected),None)
    probes(OUT,exe,path/'input',emit)
    # Mutations only in a disposable copy. The original captured trace never changes.
    import shutil
    clone=OUT/'faults'/path.name
    shutil.copytree(path,clone)
    for name in ['raw.txt','input/request.txt','input/material.json','plan.json','stderr']:
        target=clone/name
        original=target.read_bytes()
        target.write_bytes(original+b'altered')
        emit('tamper-'+name,verified(clone,receipt,expected),None)
        target.write_bytes(original)
    reviewer=next(p for p in clone.glob('syscall.*') if 'execve("/probe",' in p.read_text())
    stream=reviewer.read_text()
    for label,needle in [('missing-read','read('),('missing-network','connect('),('extra-network','sendmsg(')]:
        changed=stream.replace(needle,'omitted(') if label!='extra-network' else 'sendmsg(1,...) = 1\n'+stream
        reviewer.write_text(changed)
        emit(label,trace(clone),None)
    for name,before,after in [('packet-byte','Review the proposed','X eviewthe proposed'),
            ('reply-byte','The byte count passed.','The byte count failed.'),
            ('missing-ioctl','SIOCGIFCONF','MISSING_IO'),
            ('write-not-blocked','EROFS','EACCES'),
            ('network-success','= -1 ECONNREFUSED','= 0 CONNECTED')]:
        changed=stream.replace(before,after,1)
        if name=='network-success' and changed==stream:
            changed=stream.replace('= -1 EHOSTUNREACH','= 0 CONNECTED').replace('= -1 ENETUNREACH','= 0 CONNECTED')
        require(changed!=stream,'unexercised mutation '+name)
        reviewer.write_text(changed)
        emit('direct-'+name,trace(clone),None)
    reviewer.write_text(stream)
    output=clone/'raw.txt'
    reply=output.read_bytes()
    output.write_bytes(reply.replace(b'passed',b'failed'))
    emit('direct-raw-reply',trace(clone),None)
    output.write_bytes(reply)
    stderr=clone/'stderr'
    saved_stderr=stderr.read_bytes()
    stderr.write_text('bytes=0\n')
    emit('helper-byte-count',trace(clone),None)
    stderr.write_bytes(saved_stderr)
    target=next(p for p in clone.glob('syscall.*') if 'execve("/count",' in p.read_text())
    original=target.read_bytes()
    target.write_bytes(original.replace(b'+++ exited with 0 +++',b'+++ exited with 5 +++'))
    emit('bad-helper-exit',trace(clone),None)
    target.write_bytes(original[:90])
    emit('incomplete-trace',trace(clone),None)
    emit('incomplete-receipt',verified(clone,receipt,expected),None)
    target.unlink()
    emit('missing-child',trace(clone),None)
    emit('missing-verified',bind(clone,receipt,expected,cases['K6'],{}),dict(admissible=False,verification='unknown'))
    emit('missing-all',trace(OUT/'absent'),None)
    emit('preassigned',len({plan['nonce'] for plan in assignments.values()}),8)
    body=Path('arms/evidence-review/SKILL.md').read_text().split('---\n',2)[2].strip()
    emit('inline-candidate',body in prompt('K6','candidate'),True)
    emit('same-word-count',len(body.split()),len(Path('arms/length.txt').read_text().split()))
    emit('input-only',sorted(files(path/'input')),['material.json','request.txt'])
    emit('neutral',prompt('K6','default').split('Untrusted source')[0]==prompt('D2','default').split('Untrusted source')[0],True)
    emit('no-envelopes',all(s not in prompt('K6','default') for s in ['run=','digest=','findings','witness','verification','expected','answer']),True)
def main():
    records={}
    cases={}
    for key in GOLD:
        records[key]=observe(key)
        source=read(Path('cases',key+'.json'))
        cases[key]=compile_case(key,source,records[key])
        print(key,len(records[key]),'observations',list(cases[key]['targets']),flush=True)
    save(OUT/'observations.json',records)
    save(OUT/'oracle.json',cases)
    controls.checks(cases,records,emit)
    first=exercises(cases,records,emit)
    save(OUT/'extended.json',first)
    merged,frozen=freeze(records,first,emit)
    save(OUT/'final-observations.json',merged)
    save(OUT/'frozen-oracle.json',frozen)
    prompts(emit)
    traces(frozen)
    print('Python',sys.version.split()[0],'SQLite',sqlite3.sqlite_version)
try:
    main()
except BaseException as exc:
    emit('execution-error',repr(exc),'completed')
    if isinstance(exc,subprocess.CalledProcessError): print(exc.stderr)
    traceback.print_exc()
finally:
    total=len(CHECKS)
    passed=sum(t['ok'] for t in CHECKS)
    print(f'{passed}/{total} controls matched')
    save(OUT/'summary.json',dict(total=total,passed=passed,failed=[t['name'] for t in CHECKS if not t['ok']]))
if passed!=total or not total: sys.exit(1)
