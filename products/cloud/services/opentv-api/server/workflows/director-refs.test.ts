import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CanvasNode, StoryEntity } from '../../../../packages/opentv-shared/types.ts';
import {
  classifyUpstreamRefNodes,
  hasDirectedPath,
  matchShotReferenceNodeIds,
  matchesCharacterName,
  resolveTargetDirectorNodeIds,
} from './director-refs.ts';

function makeImageNode(id: string, label: string, extra: Partial<CanvasNode['data']> = {}): CanvasNode {
  return {
    id,
    type: 'image',
    position: { x: 0, y: 0 },
    data: {
      label,
      nodeType: 'image',
      status: 'idle',
      prompt: '',
      ...extra,
    },
  };
}

describe('director-refs character turnaround wiring and shot matching', () => {
  it('resolves target Director nodes by explicit sourceNodeId, upstream script/text edge, single-director fallback, or multi-director text match', () => {
    const dirA: CanvasNode = {
      id: 'dir-a',
      type: 'director',
      position: { x: 400, y: 0 },
      data: { label: 'Director A', nodeType: 'director', status: 'idle', prompt: '侦探林夜雨夜天台追凶' },
    };
    const dirB: CanvasNode = {
      id: 'dir-b',
      type: 'director',
      position: { x: 400, y: 400 },
      data: { label: 'Director B', nodeType: 'director', status: 'idle', prompt: '仙侠剑客陆沉御剑破云' },
    };
    const scriptA: CanvasNode = {
      id: 'script-a',
      type: 'script',
      position: { x: 0, y: 0 },
      data: { label: 'Script A', nodeType: 'script', status: 'idle', prompt: '林夜剧情' },
    };

    // Single director fallback without sourceNodeId
    assert.deepEqual(resolveTargetDirectorNodeIds({ nodes: [dirA], edges: [] }), ['dir-a']);

    // Explicit director sourceNodeId picks only that director on multi-director canvas
    assert.deepEqual(
      resolveTargetDirectorNodeIds({ nodes: [dirA, dirB], edges: [] }, 'dir-b'),
      ['dir-b'],
    );

    // Upstream script sourceNodeId follows outgoing edge to its connected director
    assert.deepEqual(
      resolveTargetDirectorNodeIds(
        { nodes: [scriptA, dirA, dirB], edges: [{ id: 'e1', source: 'script-a', target: 'dir-a' }] },
        'script-a',
      ),
      ['dir-a'],
    );

    // Multi-hop text -> script -> director chain resolves only the downstream director on multi-director canvas
    const textA: CanvasNode = {
      id: 'text-a',
      type: 'text',
      position: { x: -200, y: 0 },
      data: { label: 'Brief A', nodeType: 'text', status: 'idle', prompt: 'Brief A' },
    };
    assert.deepEqual(
      resolveTargetDirectorNodeIds(
        {
          nodes: [textA, scriptA, dirA, dirB],
          edges: [
            { id: 'e0', source: 'text-a', target: 'script-a' },
            { id: 'e1', source: 'script-a', target: 'dir-a' },
          ],
        },
        'text-a',
        'Brief A',
      ),
      ['dir-a'],
    );

    // Multi-director without sourceNodeId disambiguates only when matching a unique director
    assert.deepEqual(
      resolveTargetDirectorNodeIds({ nodes: [dirA, dirB], edges: [] }, undefined, '仙侠剑客陆沉御剑破云'),
      ['dir-b'],
    );

    // Concatenated/aggregated canvas text matching multiple directors must return empty list instead of cross-wiring all directors
    assert.deepEqual(
      resolveTargetDirectorNodeIds(
        { nodes: [dirA, dirB], edges: [] },
        undefined,
        '侦探林夜雨夜天台追凶\n\n仙侠剑客陆沉御剑破云',
      ),
      [],
    );

    // Ambiguous multi-director with unrelated text returns empty list instead of guessing
    assert.deepEqual(
      resolveTargetDirectorNodeIds({ nodes: [dirA, dirB], edges: [] }, undefined, 'unrelated premise'),
      [],
    );

    // Cycle detection prevents connecting character node into a director that already reaches it
    assert.equal(
      hasDirectedPath(
        [
          { source: 'dir-a', target: 'mid' },
          { source: 'mid', target: 'char-1' },
        ],
        'dir-a',
        'char-1',
      ),
      true,
    );
    assert.equal(
      hasDirectedPath([{ source: 'char-1', target: 'dir-a' }], 'dir-a', 'char-1'),
      false,
    );
  });

  it('matches only participating characters in multi-character scripts while preserving shared scene/3D refs', () => {
    const charLin = makeImageNode('char-lin', '角色三视图 · 林夜', { role: 'character' });
    const charSu = makeImageNode('char-su', '角色三视图 · 苏晚', { role: 'character' });
    const sceneRef = makeImageNode('scene-dock', '场景参考 · 旧码头', { role: 'scene' });
    const stage3dRef: CanvasNode = {
      id: 'stage-1',
      type: 'stage3d',
      position: { x: 0, y: 200 },
      data: { label: '3D Blocking', nodeType: 'stage3d', status: 'idle' },
    };
    const entities: StoryEntity[] = [
      { id: 'e1', name: '林夜', kind: 'character', description: '黑风衣侦探', visualPrompt: 'male detective', refNodeId: 'char-lin' },
      { id: 'e2', name: '苏晚', kind: 'character', description: '女黑客', visualPrompt: 'female hacker', refNodeId: 'char-su' },
      { id: 'e3', name: '旧码头', kind: 'scene', description: '海边旧码头', visualPrompt: 'rainy harbor dock', refNodeId: 'scene-dock' },
    ];
    const upstream = [charLin, charSu, sceneRef, stage3dRef];

    // Solo shot via explicit characters[] does NOT pull in unrelated character even if mentioned in dialogue
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '天台来电',
          scene: '林夜独自在雨中接听电话',
          visualPrompt: 'Detective in black trench coat alone on rooftop',
          dialogue: '苏晚，芯片到底在哪里？',
          characters: ['林夜'],
        },
        upstream,
        entities,
      ),
      ['char-lin', 'scene-dock', 'stage-1'],
    );

    // Solo shot for second character via text fallback (without characters[]) matches visual fields before dialogue
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '终端破解',
          scene: '苏晚在地下室紧盯全息屏幕',
          visualPrompt: 'Hacker typing fast on holo console',
          dialogue: '林夜，只有三分钟了！',
        },
        upstream,
        entities,
      ),
      ['char-su', 'scene-dock', 'stage-1'],
    );

    // Two-character confrontation wires BOTH turnarounds plus shared refs
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '码头对峙',
          scene: '林夜与苏晚在集装箱前汇合',
          visualPrompt: 'Detective and hacker facing each other',
          characters: ['林夜', '苏晚'],
        },
        upstream,
        entities,
      ),
      ['char-lin', 'char-su', 'scene-dock', 'stage-1'],
    );

    // Pure characterless establishing shot wires ONLY shared refs (zero character turnarounds)
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '空镜建立',
          scene: '暴雨中的集装箱码头航拍全景',
          visualPrompt: 'Empty neon rainy dock aerial wide shot',
          characters: [],
        },
        upstream,
        entities,
      ),
      ['scene-dock', 'stage-1'],
    );
  });

  it('handles single-character fallback and enforces ASCII word boundaries to avoid substring false positives', () => {
    const charLin = makeImageNode('char-lin', 'Character Turnaround · Lin', { role: 'character' });
    const charKai = makeImageNode('char-kai', 'Character Turnaround · Kai', { role: 'character' });

    // "Lin" must NOT match "skyline" or "lighting"
    assert.equal(matchesCharacterName('Neon skyline with cyan lighting', 'Lin'), false);
    assert.equal(matchesCharacterName("Detective Lin's black coat in rain", 'Lin'), true);

    // Multi-character with word-boundary Latin names
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: 'Rooftop Reveal',
          scene: 'Kai stands beneath the neon skyline',
          visualPrompt: 'Kai watching the rainy skyline',
        },
        [charLin, charKai],
        [],
      ),
      ['char-kai'],
    );

    // Single-character script falls back to the lone character when shot omits the name
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: 'Opening',
          scene: 'The detective steps into the rain',
          visualPrompt: 'Detective in trench coat under neon sign',
        },
        [charLin],
        [],
      ),
      ['char-lin'],
    );

    // Single-character script respects explicit empty characters: [] on pure establishing shots
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: 'Empty Alley',
          scene: 'Rain splashes across empty asphalt',
          visualPrompt: 'Empty wet neon alley, no people',
          characters: [],
        },
        [charLin],
        [],
      ),
      [],
    );

    // Bilingual entity aliases ("林夜 (Lin Ye)") classify and match either language
    const bilingual = classifyUpstreamRefNodes(
      [makeImageNode('char-bi', '角色三视图 · 林夜')],
      [{ id: 'e1', name: '林夜 (Lin Ye)', kind: 'character', description: 'detective', visualPrompt: 'detective', refNodeId: 'char-bi' }],
    );
    assert.equal(bilingual.characterRefs.length, 1);
    assert.ok(bilingual.characterRefs[0].names.includes('林夜'));
    assert.ok(bilingual.characterRefs[0].names.includes('Lin Ye'));

    // Suffix-style, plain-name, hyphenated, and view-metadata turnaround labels extract clean character aliases
    const suffixClassified = classifyUpstreamRefNodes([
      makeImageNode('c-zh-sep', '林夜 · 角色三视图', { role: 'character' }),
      makeImageNode('c-en-sep', 'Jean-Luc - Character Turnaround', { role: 'character' }),
      makeImageNode('c-zh-compact', '苏晚三视图', { role: 'character' }),
      makeImageNode('c-plain-zh', '林夜', { role: 'character' }),
      makeImageNode('c-plain-en', 'Lin Ye', { role: 'character' }),
      makeImageNode('c-view-zh', '林夜 · 角色三视图 · 正面', { role: 'character' }),
      makeImageNode('c-view-en', 'Lin Ye · Character Turnaround · Front View', { role: 'character' }),
      makeImageNode('c-paren-view', '林夜 (正面)', { role: 'character' }),
      makeImageNode('c-boilerplate', '角色三视图', { role: 'character' }),
      makeImageNode('c-generic-img', 'Image 1', { role: 'character' }),
    ]);
    assert.deepEqual(suffixClassified.characterRefs.map((r) => [r.node.id, r.names]), [
      ['c-zh-sep', ['林夜']],
      ['c-en-sep', ['Jean-Luc']],
      ['c-zh-compact', ['苏晚']],
      ['c-plain-zh', ['林夜']],
      ['c-plain-en', ['Lin Ye']],
      ['c-view-zh', ['林夜']],
      ['c-view-en', ['Lin Ye']],
      ['c-paren-view', ['林夜']],
      ['c-boilerplate', []],
      ['c-generic-img', []],
    ]);

    // Multi-character matching works with plain-name character labels (no entities table)
    const plainNameNodes = [
      makeImageNode('char-lin-plain', '林夜', { role: 'character' }),
      makeImageNode('char-su-plain', '苏晚 · 角色三视图 · 正面', { role: 'character' }),
    ];
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '天台特写',
          scene: '侦探独自抬头看雨',
          visualPrompt: 'Detective alone in rain',
          characters: ['林夜'],
        },
        plainNameNodes,
      ),
      ['char-lin-plain'],
    );
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '屏幕反光',
          scene: '苏晚紧盯终端屏幕',
          visualPrompt: 'Hacker staring at console',
          characters: ['苏晚'],
        },
        plainNameNodes,
      ),
      ['char-su-plain'],
    );

    // Partial explicit characters[] match (e.g. mixed Chinese + untranslated English alias) recovers the second
    // character from visual shot fields without polluting solo shots where all explicit entries matched
    const partialMatchNodes = [
      makeImageNode('char-lin', '林夜 · 角色三视图', { role: 'character' }),
      makeImageNode('char-su', '苏晚 · 角色三视图', { role: 'character' }),
    ];
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '林夜与苏晚对峙',
          scene: '林夜和苏晚在雨夜码头面对面站立',
          visualPrompt: 'Lin Ye and Su Wan confronting each other',
          characters: ['林夜', 'Su Wan'],
        },
        partialMatchNodes,
      ),
      ['char-lin', 'char-su'],
    );
    assert.deepEqual(
      matchShotReferenceNodeIds(
        {
          title: '林夜突破防线',
          scene: '林夜独自甩开路人警卫',
          visualPrompt: 'Lin Ye evading security guard alone',
          dialogue: '苏晚，我马上到！',
          characters: ['林夜', '警卫'],
        },
        partialMatchNodes,
      ),
      ['char-lin'],
    );
  });
});
