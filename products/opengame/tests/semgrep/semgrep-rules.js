// Run with semgrep --test --config .security/semgrep-rules.yml tests/semgrep/semgrep-rules.js
// ruleid: opengame-forbid-node-vm
import vm from 'node:vm';
// ruleid: opengame-forbid-node-vm
import * as legacyVm from 'vm';
// ruleid: opengame-forbid-node-vm
import { Script as VmScript } from 'node:vm';
// ruleid: opengame-forbid-node-vm
import legacy, { createContext } from 'vm';
// ruleid: opengame-forbid-node-vm
import 'node:vm';
// ruleid: opengame-forbid-node-vm
import 'vm';
// ok: opengame-forbid-node-vm
import './vm';
// ok: opengame-forbid-node-vm
import 'node:v8';

// ruleid: opengame-forbid-node-vm
import('node:vm');
// ruleid: opengame-forbid-node-vm
import('vm');
// ruleid: opengame-forbid-node-vm
require('node:vm');
// ruleid: opengame-forbid-node-vm
require('vm');

export { vm, legacyVm, VmScript, legacy, createContext };
