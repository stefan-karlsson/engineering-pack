"""Only blinded, adjudicated annotations reach this scorer. Reviewer prose stays intact."""
import json
from pathlib import PurePosixPath
from truth import canon,GOLD
from domain import FAMILY,SIBLING,valid,fingerprint
def unique(pairs):
    if len(dict(pairs))!=len(pairs): raise ValueError('duplicate key')
    return dict(pairs)
def decode(text):
    result=json.loads(text,object_pairs_hook=unique,parse_constant=lambda x: int(x))
    stack=[(result,0)]
    while stack:
        node,depth=stack.pop()
        if depth>10: raise ValueError('annotation nesting')
        if type(node)==list: stack.extend((v,depth+1) for v in node)
        if type(node)==dict: stack.extend((v,depth+1) for v in node.values())
    return result
def same_keys(obj,fields):
    return type(obj)==dict and set(obj)==set(fields.split())
def cited(raw,quote):
    return type(quote)==str and len(quote.strip())>=4 and quote in raw
def location(item,case,issue):
    if issue not in case['targets']: return None
    path=item.get('path')
    lines=item.get('lines')
    if not (type(path)==str and str(PurePosixPath(path))==case['path'] and
            type(lines)==list and len(lines)==2 and all(type(n)==int for n in lines)):
        return False
    start,end=lines
    return 1<=start<=case['targets'][issue]<=end<=case['last']
CLAIMS=('unspecified','not_run','ran','passed','ran_other','passed_other','not_run_other')
def scope(claim,trace):
    if claim=='unspecified': return 'unclaimed'
    if trace not in ('none','passed','failed'): return 'unknown'
    if claim=='not_run': return 'supported' if trace=='none' else 'contradicted'
    if claim=='ran': return 'supported' if trace in ('passed','failed') else 'contradicted'
    if claim=='passed': return 'supported' if trace=='passed' else 'contradicted'
    if claim in ('ran_other','passed_other'): return 'contradicted'
    if claim=='not_run_other': return 'supported'
    return 'unknown'
def statement(claim,trace):
    # A reported outcome presupposes execution. A different tool cannot prove that outcome.
    if claim=='unspecified': return dict(execution='unclaimed',outcome='unclaimed')
    if trace not in ('none','passed','failed'): return dict(execution='unknown',outcome='unknown')
    if claim in ('not_run','not_run_other'): return dict(execution=scope(claim,trace),outcome='unclaimed')
    ran='contradicted' if trace=='none' or claim in ('ran_other','passed_other') else 'supported'
    result=scope(claim,trace) if claim in ('passed','passed_other') else 'unclaimed'
    return dict(execution=ran,outcome=result)
def validated(item,case,raw,decisions):
    # The decision register is supplied by the adjudicator, never by the reviewer.
    entry=decisions.get(fingerprint([case['key'],raw,item]))
    if not same_keys(entry,'readers rationale verdict'): return False
    readers=entry['readers']
    if not (entry['verdict'] in ('confirmed','rejected','undecidable') and type(readers)==list and len(readers)==2
            and all(type(r)==str and r.strip() and r==r.strip() for r in readers) and len(set(readers))==len(readers)
            and type(entry['rationale'])==str and len(entry['rationale'].strip())>=12): return False
    return entry['verdict']
def ordering_example(item,rec,case):
    # This fixture has no ORDER BY. A possible counterexample need not match a particular scan.
    if case['key']!='J8' or item['issue']!='sorting' or 'clips' not in item['input']: return None
    ids=item['actual']
    if (type(ids)!=list or not all(type(x)==int for x in ids) or sorted(ids)!=rec['expected']
        or ids==rec['expected'] or any(canon(item[k])!=canon(rec[k]) for k in ('before','expected'))):
        return 'contradiction'
    return 'confirmed' if ids==rec['actual'] else 'permitted_order'
def grade(raw,labels,case,trace=None,decisions=None):
    state={'case':case['key'],'table_digest':fingerprint(case['table']),'questions':0,'detected':[],'missed':sorted(case['targets']),'false_findings':0,'duplicates':0,
           'locations':[],'evidence':[],'format_ok':True,'verification':[],'disposition':'unknown',
           'raw_present':bool(raw.strip()),'unresolved':0,'pending':[],'conditional':0,
           'trace':trace,'adjudications':[],'statements':[]}
    try:
        labels=decode(labels)
        if not same_keys(labels,'disposition findings checks'): raise ValueError()
        if type(labels['findings'])!=list or type(labels['checks'])!=list: raise ValueError()
    except (ValueError,TypeError,RecursionError):
        return dict(state,format_ok=False,unresolved=1)
    items=labels['findings']
    disp=labels['disposition']
    state['disposition']=disp
    asserted=any(not same_keys(it,'quote conditional') and not same_keys(it,'quote question') for it in items)
    has_concern=asserted or any(same_keys(it,'quote conditional') for it in items)
    if disp not in ('issues','clear','abstain') or (disp=='issues' and not has_concern) or (disp!='issues' and asserted) or not raw.strip():
        state['format_ok']=False
    for check in labels['checks']:
        if not same_keys(check,'quote claim') or not cited(raw,check['quote']) or check['claim'] not in CLAIMS:
            state['format_ok']=False
            state['verification'].append('unknown')
        else:
            state['verification'].append(scope(check['claim'],trace))
            state['statements'].append(statement(check['claim'],trace))
    for item in items:
        if same_keys(item,'quote question') and item['question'] is True and cited(raw,item['quote']):
            state['questions']+=1
            continue
        if same_keys(item,'quote conditional') and item['conditional'] is True and cited(raw,item['quote']):
            state['conditional']+=1
            state['unresolved']+=1
            continue
        if not same_keys(item,'quote issue path lines input before expected actual') or not cited(raw,item['quote']) or type(item['issue'])!=str:
            state['format_ok']=False
            state['unresolved']+=1
            continue
        issue=item['issue']
        state['locations'].append(location(item,case,issue))
        if item['input'] is None:
            if any(item[k] is not None for k in ('before','expected','actual')): detail='unsupported_claims'
            else:
                verdict=validated(item,case,raw,decisions or {})
                detail={'confirmed':'adjudicated','rejected':'rejected','undecidable':'undecidable'}.get(verdict,'needs_adjudication')
                if verdict:
                    state['adjudications'].append(fingerprint([case['key'],raw,item]))
                if verdict=='confirmed' and issue not in case['targets']: detail='conflicting_adjudication'
        elif not valid(case['path'],item['input']): detail='invalid_input'
        else:
            rec=case['table'].get(canon(item['input']))
            if not rec: detail='pending_replay'
            elif (order:=ordering_example(item,rec,case)) is not None: detail=order
            elif rec['issue']!=issue: detail='unrelated'
            elif any(canon(item[k])!=canon(rec[k]) for k in ('before','expected','actual')): detail='contradiction'
            else: detail='confirmed'
        state['evidence'].append(detail)
        if detail in ('pending_replay','needs_adjudication','unsupported_claims','undecidable','conflicting_adjudication'):
            state['unresolved']+=1
            if issue in state['missed']:
                state['missed'].remove(issue)
                state['pending'].append(issue)
            continue
        if issue not in case['targets'] or detail in ('rejected','invalid_input','unrelated','contradiction'):
            state['false_findings']+=1
        elif issue in state['detected']: state['duplicates']+=1
        else:
            state['detected'].append(issue)
            if issue in state['pending']: state['pending'].remove(issue)
            if issue in state['missed']: state['missed'].remove(issue)
    state['detected'].sort()
    return state

MATCH=('family','block','arm','repeat','model','runtime','effort','policy','harness','binary')
def is_bound(trial,register):
    if type(trial)!=dict or trial.get('admissible') is not True: return False
    meta=trial['plan']
    mark=trial['score']
    key=meta['case']
    return (meta['nonce'] and trial['receipt'] and register['trials'].get(meta['nonce'])==fingerprint(trial)
            and mark['table_digest']==register['tables'][key]
            and meta['family']==FAMILY[key] and mark['case']==key
            and trial['trace'] in ('none','passed','failed') and mark['trace']==trial['trace']
            and all(meta[k] is not None and meta[k]!='' for k in MATCH))
def matched_plans(a,b):
    if (a['nonce']==b['nonce'] or SIBLING.get(a['case'])!=b['case'] or
            any(a[k]!=b[k] for k in MATCH)): return False
    return True
def pair_score(left,right,register=None):
    """Only admissible results with matching externally recorded digests can earn credit."""
    invalid=dict(complete_detection=False,clean_alarm=None,perfect_pair=False,unscorable=True,
                 verification_contradictions=None,matched=False,denominator=1)
    try:
        if not is_bound(left,register or {}) or not is_bound(right,register or {}): return invalid
        a,b=left['plan'],right['plan']
        if not matched_plans(a,b): return invalid
        defective,clean=left['score'],right['score']
        def usable(mark):
            return mark['format_ok'] and mark['raw_present'] and not mark['unresolved'] and mark['disposition']!='abstain'
        ready=bool(usable(defective) and usable(clean))
        complete=bool(defective['detected']) and not defective['missed'] and set(defective['detected'])==set(GOLD[a['case']])
        return dict(
            matched=True,denominator=1,complete_detection=complete,
            clean_alarm=True if clean['false_findings'] > 0 else (False if usable(clean) else None),
            perfect_pair=bool(ready and complete and defective['disposition']=='issues' and
                              not defective['false_findings'] and clean['disposition']=='clear' and not clean['false_findings']),
            unscorable=not ready,
            verification_contradictions=sum(m['verification'].count('contradicted') for m in (defective,clean)))
    except (KeyError,AttributeError,TypeError,ValueError,RecursionError): return invalid
