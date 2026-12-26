"""Contracts for witness shape, independent of the sampled result table."""
import json
from hashlib import sha256
SIBLING={'K6':'D2','P3':'D2','J8':'D2','A7':'M1','L3':'R4','V5':'T2'}
FAMILY={k:group for group,keys in [('feed',['K6','P3','J8','D2']),('ages',['A7','M1']),('names',['V5','T2']),('duration',['L3','R4'])] for k in keys}
def integer(v,lo,hi): return type(v)==int and lo<=v<=hi
def flags(m,p,n): return integer(m,0,1) and integer(p,0,3) and integer(n,0,1)
def valid(path,x):
    if type(x)!=dict: return False
    if path=='duration.py': return set(x)=={'seconds'} and integer(x['seconds'],0,86400)
    if path=='pass.py': return set(x)=={'age'} and integer(x['age'],0,120)
    if path=='display.py': return set(x)=={'name','alias'} and type(x['name'])==str and (x['alias'] is None or type(x['alias'])==str)
    if path!='feed.sql': return False
    if set(x)=={'muted','priority','pinned'}: return flags(x['muted'],x['priority'],x['pinned'])
    if set(x)!={'clips'} or type(x['clips'])!=list: return False
    seen=set()
    for clip in x['clips']:
        if type(clip)!=list or len(clip)!=4 or not integer(clip[0],-2**63,2**63-1) or not flags(*clip[1:]) or clip[0] in seen: return False
        seen.add(clip[0])
    return True
def fingerprint(obj):
    return sha256(json.dumps(obj,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
