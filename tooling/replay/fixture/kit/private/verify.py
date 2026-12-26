"""Re-validate an attempt by an externally retained results digest, without replay or generation."""
import json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from launch import manifest,digest,preflight
from trials import read,bind,annotate
from truth import require,canon,compile_case,GOLD
from grade import pair_score
from replay_inputs import exercises,freeze
from inspection import check_exports
from domain import fingerprint
from controls import checks
out=Path(sys.argv[1]).resolve()
expected=sys.argv[2]
require(digest(out/'results.sha256')==expected,'wrong external results digest')
require(manifest(out,{'results.sha256'})==(out/'results.sha256').read_text(),'artifact drift')
state=read(out/'status.json')
require(state['state']=='passed' and out.name==state['attempt'] and preflight()==state['inputs'],'attempt invalid')
require((out/'sources.sha256').read_bytes()==Path('sources.sha256').read_bytes(),'wrong kit')
cases=read(out/'oracle.json')
records=read(out/'observations.json')
for key in GOLD:
    require(canon(compile_case(key,read(Path('cases',key+'.json')),records[key]))==canon(cases[key]),'changed oracle')
def emit(name,result,expected):
    require(canon(result)==canon(expected),name)
merged,frozen=freeze(records,read(out/'extended.json'),emit,read(out/'final-observations.json'))
require(canon(frozen)==canon(read(out/'frozen-oracle.json')),'altered frozen oracle')
tables={key:fingerprint(case['table']) for key,case in frozen.items()}
ledger=read(out/'registry.json')
assignments=read(out/'assignments.json')
require(set(ledger)=={'none','ran','denied','failed','invented','other','paired','mismatch'},'incomplete registry')
for mode,trial in ledger.items():
    expected_plan=assignments[mode]
    require(trial['plan']==expected_plan,'assignment changed')
    path=out/'trials'/expected_plan['nonce']
    require(expected_plan['mode']==mode and expected_plan['harness']==state['inputs'],'wrong condition')
    annotation=annotate((path/'raw.txt').read_text())
    actual=bind(path,trial['receipt'],expected_plan,frozen[expected_plan['case']],annotation)
    require(actual['admissible'] and canon(actual)==canon(trial['result']),'invalid binding')
register={r['plan']['nonce']:fingerprint(r['result']) for r in ledger.values()}
for trial in ledger.values():
    result=trial['result']
    require(result['table_digest']==result['score']['table_digest']==tables[trial['plan']['case']],'mixed oracle versions')
register=dict(trials=register,tables=tables)
require(read(out/'result-index.json')==register,'incorrect result index')
require(pair_score(ledger['none']['result'],ledger['paired']['result'],register)==read(out/'pair-check.json'),'wrong pair')
require(check_exports(out,read(out/'private-mapping.json'),set(register['trials']))==16,'blinding')
summary=read(out/'summary.json')
rows=[json.loads(line) for line in (out/'checks.jsonl').read_text().splitlines()]
require(len(rows)==summary['total']==summary['passed'] and all(row['ok'] for row in rows),'controls failed')
checks(cases,records,emit)
exercises(cases,records,emit,read(out/'extended.json'))
print('Integrity, oracle, extensions, eight bindings, matched abstention and reader exports verified.')
