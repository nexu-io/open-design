import { existsSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { internalName } from '../../../../src/next-identity.ts';
import { check, within } from './oracle.mjs';

export function verifyRecovery({a,watch,programs,root,id,pending,current,scratch,stage,
  transaction,installed,removed,pass}) {
  const read = file => JSON.parse(readFileSync(within(scratch,file),'utf8'));
  const leaf = intent => {
    check(/^[a-f0-9]{32}$/.test(intent.id) &&
      intent.savedName === internalName+' - Saved files '+intent.id,'invalid-saved-name');
    return intent.savedName;
  };
  const expected = new Map();
  const receipts = () => readdirSync(programs).filter(f => f.startsWith('.'+id+'.') && f.endsWith('.saved.json'));
  function verify() {
    check(receipts().length === expected.size,'receipt-count');
    for (const file of receipts()) {
      const intent = read(join(programs,file));
      const name = leaf(intent);
      check(file === '.'+id+'.'+intent.id+'.saved.json' && expected.has(name),'wrong-receipt');
      const doc = within(scratch,join(programs,name,'my notes.txt'));
      check(readFileSync(doc,'utf8') === expected.get(name),'wrong-document');
    }
    watch.verify();
  }
  transaction(current);
  installed(current);
  for (let index=0; index<Number(a.rounds); index++) {
    const label = 'personal-'+index;
    watch.put(root,label,'my notes.txt');
    transaction(current,'uninstall');
    removed();
    verify();
    watch.expectPreservation(root);
    if (a.phase) {
      transaction(stage('stop-'+index),'install',23,a.phase);
      const intent = existsSync(pending) ? read(pending) : null;
      if (intent?.phase === 'prepared') {
        const name = leaf(intent);
        const location = a.phase === 'prepared' ? root : join(programs,name);
        check(readFileSync(within(scratch,join(location,'my notes.txt')),'utf8') === 'private:'+label,'lost-at-stop');
        pass('pending','Before restart the journal distinguishes the proposed and actual saved directory');
      }
      if (a.loss === 'yes') {
        check(intent?.phase === 'prepared','no-prepared-journal');
        leaf(intent);
        renameSync(within(scratch,join(programs,'.od-install-'+intent.id)),within(scratch,join(scratch,'held-'+index)));
      }
    }
    // A new invocation extracts into a fresh plugin directory.
    const retry = stage('resume-'+index);
    transaction(retry,'install',14);
    installed(retry);
    const notice = readFileSync(join(retry,'saved.txt'),'utf16le');
    check(!expected.has(notice),'reused-saved-name');
    expected.set(notice,'private:'+label);
    verify();
    pass('receipt-'+index,'Dialog input and durable relative receipt locate the corresponding original document');
  }
  transaction(current,'uninstall');
  removed();
  verify();
  pass('after-uninstall','All saved locations and distinct original files remain discoverable after uninstall');
}
