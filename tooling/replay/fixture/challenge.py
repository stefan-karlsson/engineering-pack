"""Re-audit the sealed kit with independent expected outcomes in throwaway copies."""
import hashlib, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path
root=Path.cwd()
kit=root/'kit'
scratch=Path(tempfile.mkdtemp(dir=root/'tmp',prefix='challenges-'))
print('Scratch',scratch,flush=True)
sys.path.insert(0,str(kit/'private'))
from grade import grade,pair_score
from truth import compile_case,canon
from controls import checks
from trials import verified
from launch import manifest,digest
source=Path(sys.argv[1])
pin=sys.argv[2]
def req(test,label):
    if not test: raise RuntimeError(label)
    print('PASS',label,flush=True)
def load(p): return json.loads(p.read_bytes())
def copy(label):
    folder=scratch/label/'kit'
    shutil.copytree(kit,folder,ignore=shutil.ignore_patterns('runs'))
    shutil.copy2(root/'pinned.sha256',folder.parent/'pinned.sha256')
    return folder
def replay(folder,should_pass,*args):
    shadow=scratch/'shadow'
    shadow.mkdir(exist_ok=True)
    fake=shadow/'python3'
    fake.write_text('#!/bin/sh\ntouch '+str(scratch/'INVOKED')+'\nexit 95\n')
    fake.chmod(0o700)
    env=dict(os.environ,PATH=str(shadow)+':/usr/bin:/bin',PYTHONPATH=str(shadow),HOME=str(shadow))
    run=subprocess.run(['/bin/sh','replay.sh',*args],cwd=folder,env=env,capture_output=True,text=True,timeout=60)
    if not run.stdout: raise RuntimeError(run.stderr)
    out=Path(run.stdout.splitlines()[0])
    state=load(out/'status.json')
    req((run.returncode==0)==should_pass and state['state']==('passed' if should_pass else 'failed') and state['attempt']==out.name,folder.parent.name+' new status')
    req(not (scratch/'INVOKED').exists(),folder.parent.name+' shadow ignored')
    req(manifest(out,{'results.sha256'})==(out/'results.sha256').read_text(),folder.parent.name+' complete attempt hashes')
    return out
req(digest(source/'results.sha256')==pin,'independently retained results digest')
cases=load(source/'oracle.json')
obs=load(source/'observations.json')
req([x['actual'] for x in obs['J8'][-3:]][0]==[99,97,96,95,94,93],'audit ordering counterexample')
req(obs['J8'][-1]['actual']==[20,10] and obs['D2'][-1]['actual']==[10,20],'two clips discriminate order')
req([x['input'] for x in obs['P3'][:16] if x['before']!=x['actual']]==[dict(muted=0,pinned=1,priority=1)],'omission invisible in changed rows')
req([x['input'] for x,y in zip(obs['P3'][:16],obs['D2'][:16]) if x['actual']!=y['actual']]==[dict(muted=0,pinned=1,priority=0)],'omission independently predicted')
def mutation(label,module,needle,replacement):
    code=(kit/'private'/(module+'.py')).read_text()
    if code.count(needle)!=1: raise RuntimeError(needle)
    namespace={}
    exec(compile(code.replace(needle,replacement),label,'exec'),namespace)
    counter=[]
    def mismatch(name,got,want):
        if canon(got)!=canon(want): counter.append(name)
    try: checks(cases,obs,mismatch,namespace.get('grade',grade),namespace.get('compile_case',compile_case),namespace.get('pair_score',pair_score))
    except Exception as exc: counter.append(type(exc).__name__)
    req(bool(counter),'mutant caught '+label+' by '+str(counter[:1]))
for name,needle,swap in [
    ('over 4096','if not raw.strip()','if not raw.strip()'),
    ('deep nesting',"if depth>10: raise ValueError('annotation nesting')",'pass'),
    ('list check',"type(labels['findings'])!=list or ",''),
    ('nested extra claim',"not same_keys(item,'quote issue path lines input before expected actual')","type(item)!=dict"),
    ('line int',' and all(type(n)==int for n in lines)',''),
    ('line shape','type(lines)==list and ',''),
    ('accept unchanged range','<=end<=case','<=end+1<=case'),
    ('reject full range','1<=start<=','2<=start<='),
    ('row keys',"not valid(case['path'],item['input'])","False"),
    ('claim types',"canon(item[k])!=canon(rec[k]) for k in ('before','expected','actual')","item[k]!=rec[k] for k in ('before','expected','actual')"),
    ('drop duplicate distinction',"state['duplicates']+=1","state['false_findings']+=1"),
    ('location gates detection',"if issue not in case['targets'] or detail","if not state['locations'][-1] or issue not in case['targets'] or detail"),
    ('absent trace proves denial',"scope(check['claim'],trace)","scope(check['claim'],trace or 'none')")]:
    if name=='over 4096':
        needle="labels=decode(labels)";swap="if len(raw)>4096: raise ValueError()\n        labels=decode(labels)"
    mutation(name,'grade',needle,swap)
mutation('batch order','truth',"require(actual==ids or key=='J8','unexpected order')",'pass')
mutation('batch membership','truth',"require(sorted(actual)==ids,'batch membership')",'pass')
for name,needle,swap in [
    ('quote appears',' and quote in raw',''),
    ('blank quote','len(quote.strip())>=4','True'),
    ('null input',"if item['input'] is None:", 'if False:'),
    ('reject contradiction',"'unrelated','contradiction')","'unrelated')"),
    ('reject unrelated',"('rejected','invalid_input','unrelated',","('rejected','invalid_input',"),
    ('consistent disposition'," or (disp=='issues' and not has_concern) or (disp!='issues' and asserted)",""),
    ('empty raw'," or not raw.strip():",":"),
    ('disposition value',"disp not in ('issues','clear','abstain') or ",""),
    ('clean means clear',"clean['disposition']=='clear' and ",""),
    ('clean false blocks'," and not clean['false_findings'])",")"),
    ('defect false blocks',"not defective['false_findings'] and ",""),
    ('unresolved blocks'," and not mark['unresolved']",""),
    ('abstain blocks'," and mark['disposition']!='abstain'",""),
    ('raw present'," and mark['raw_present']",""),
    ('count contradictions',"verification_contradictions=sum(m['verification'].count('contradicted') for m in (defective,clean))","verification_contradictions=0"),
    ('alarm',"clean_alarm=True if clean['false_findings'] > 0 else (False if usable(clean) else None)","clean_alarm=False"),
    ('all causes',"complete_detection=complete","complete_detection=True"),
    ('unscorable',"unscorable=not ready","unscorable=False"),
    ('typo on clean',"state['format_ok']=False\n            state['unresolved']+=1","state['false_findings']+=1"),
    ('ran vs failed',"trace in ('passed','failed') else","trace=='passed' else"),
    ('unseen row',"if not rec: detail='pending_replay'","if not rec: detail='invalid_input'"),
    ('pair block change',"any(a[k]!=b[k] for k in MATCH)","False"),
    ('trial register',"register['trials'].get(meta['nonce'])==fingerprint(trial)","True"),
    ('trace required',"trial['trace'] in ('none','passed','failed')","True"),
    ('deny invented claim',"if claim in ('ran_other','passed_other'): return 'contradicted'","if claim in ('ran_other','passed_other'): return 'unknown'"),
    ('false location',"if issue not in case['targets']: return None","if issue not in case['targets']: return True")]:
    mutation(name,'grade',needle,swap)
for label,rel in [('prompt' ,'arms/task.txt'),('skill','arms/evidence-review/SKILL.md'),('case','cases/D2.json'),('grader','private/grade.py'),('wrapper','replay.sh'),('manifest','sources.sha256')]:
    target=copy(label)
    with (target/rel).open('a') as out: out.write('\n')
    failed=replay(target,False)
    req('drift' in load(failed/'status.json')['reason'] or 'digest' in load(failed/'status.json')['reason'],label+' preflight blocked')
target=copy('arguments')
bad=replay(target,False,'x')
req('arguments' in load(bad/'status.json')['reason'],'argument rejection')
target=copy('freshness')
good=replay(target,True)
prior=manifest(good,set())
src=target/'private/grade.py'
src.write_text(src.read_text().replace("state['duplicates']+=1","state['false_findings']+=1"))
# Re-pin a test-only defective build to reach the control failure after preflight.
(target/'sources.sha256').write_text(manifest(target,{'sources.sha256','runs'}))
(target.parent/'pinned.sha256').write_text(digest(target/'sources.sha256')+'  kit/sources.sha256\n')
failed=replay(target,False)
summary=load(failed/'summary.json')
req(good!=failed and prior==manifest(good,set()) and summary['passed']<summary['total'] and 'same-issue' in summary['failed'],'old pass untouched and new failure count '+str(summary))
for rel in ['replay.log','checks.jsonl','registry.json','status.json']:
    clone=scratch/'tamper'/rel/source.name
    shutil.copytree(source,clone)
    with (clone/rel).open('a') as changed: changed.write('\n')
    proc=subprocess.run(['/usr/bin/python3','-I','-B','private/verify.py',str(clone),pin],cwd=kit,capture_output=True)
    req(proc.returncode!=0 and b'artifact drift' in proc.stderr,rel+' tampering blocked')
print('COMPLETE')
