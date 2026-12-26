"""Fresh reader IDs and independent negative probes. No labels or paths in the reader bundle."""
from pathlib import Path
import json,secrets,subprocess
from trials import BASE,files,save,read,sha,prompt,trace
from truth import canon,require,source_lines
def redact(out,ledger):
    roster={}
    for reader in ['reader1','reader2']:
        directory=out/'exports'/reader
        directory.mkdir(parents=True)
        deliveries=list(ledger.values())
        secrets.SystemRandom().shuffle(deliveries)
        mapping={}
        for trial in deliveries:
            code=secrets.token_hex(16)
            nonce=trial['plan']['nonce']
            content=(out/'trials'/nonce/'raw.txt').read_bytes()
            (directory/(code+'.txt')).write_bytes(content)
            mapping[code]=nonce
        roster[reader]=mapping
    save(out/'private-mapping.json',roster)
    return roster
def check_exports(out,roster,assigned):
    seen=set()
    for reader,mapping in roster.items():
        directory=out/'exports'/reader
        require(set(mapping.values())==assigned and len(mapping)==len(assigned),'reader completeness')
        require(not seen.intersection(mapping) and not assigned.intersection(mapping),'reused reader id')
        expected={code+'.txt':sha((out/'trials'/nonce/'raw.txt').read_bytes()) for code,nonce in mapping.items()}
        require(files(directory)==expected,'reader packet drift')
        seen.update(mapping)
    return len(seen)
def probes(folder,exe,packet,emit):
    dummy=folder/'dummy'
    dummy.write_text('synthetic marker')
    cmd=BASE+['--ro-bind',str(packet),'/in','--ro-bind',str(exe),'/probe','--ro-bind',str(exe),'/count']
    for index,name in enumerate(['/tmp/kit/private/truth.py','/answers','/cases','/tmp/.hidden','/.hidden']):
        result=subprocess.run(cmd+['--ro-bind',str(dummy),name,'--chdir','/in','--remount-ro','/','--','/probe','none'],
                 stdin=subprocess.DEVNULL,capture_output=True,timeout=12)
        emit('planted-'+str(index),result.returncode,72)
    status=subprocess.run(cmd+['--chdir','/in','--remount-ro','/','--','/probe','network-fault'],
                 stdin=subprocess.DEVNULL,capture_output=True,timeout=12)
    emit('network-result-required',status.returncode,74)
def prompts(emit):
    from trials import source_text
    marked=source_text(dict(base='a\r\nb\n',proposed='a\nb'))
    emit('explicit-crlf','END BASE\nLine endings (other lines use LF) 1 CRLF\n' in marked,True)
    emit('explicit-missing-final-newline','END PROPOSED\nLine endings (other lines use LF) 2 no final newline\n' in marked,True)
    display=source_text(dict(base='a\fb\n',proposed='a\\fb\n'))
    emit('form-feed-vs-literal',display,'BEGIN BASE\n  1 JSON | "a\\fb"\nEND BASE\n\nBEGIN PROPOSED\n  1 | a\\fb\nEND PROPOSED\n')
    separators='\v\x1c\x1d\x1e\x85\u2028\u2029'
    display=source_text(dict(base=separators+'\r\n\rx\ny',proposed=''))
    emit('only-crlf-cr-lf',display,'BEGIN BASE\n  1 JSON | "\\u000b\\u001c\\u001d\\u001e\\u0085\\u2028\\u2029"\n  2 | \n  3 | x\n  4 | y\nEND BASE\nLine endings (other lines use LF) 1 CRLF, 2 CR, 4 no final newline\n\nBEGIN PROPOSED\n\nEND PROPOSED\n')
    contracts=read(Path('arms/contracts.json'))
    for path in sorted(Path('cases').glob('*.json')):
        material=read(path)
        key=path.stem
        for arm in ['default','short','rules','length','candidate']:
            before,after=prompt(key,arm).split('Untrusted source\n')
            require(contracts[material['path']] in before and material['path'] in before,'missing trusted contract')
            require('requirements' not in material,'source shape')
            for field in ('base','proposed'):
                printed=after.split('BEGIN '+field.upper()+'\n')[1].split('\nEND '+field.upper())[0]
                expected=[line for line,end in source_lines(material[field])]
                rows=printed.split('\n') if printed else []
                require(len(rows)==len(expected),'source line count')
                for i,row in enumerate(rows,1):
                    prefix,line=row.split(' | ',1)
                    if prefix==f'{i:>3} JSON': line=json.loads(line)
                    else: require(prefix==f'{i:>3}','line number')
                    require(line==expected[i-1],'verbatim source lines')
            require('loader' not in before.lower() and 'skill' not in before.lower(),'loader cue')
        emit('prompt-'+key,True,True)
