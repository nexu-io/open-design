"""Compile a locked Studio timeline with camera directions from the storyboard planner."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SKILL = ROOT / 'skills' / 'commerce-dialogue'
GUIDE = (SKILL / 'video-guide.md').read_text(encoding='utf-8').strip()


def compile_video(plan, scene, ratio='9:16'):
    framing = '横屏16:9，原生全幅横向构图，利用左右空间调度，不加黑边' if ratio == '16:9' else '竖屏9:16'
    guide = GUIDE.replace('{{framing}}', framing)
    timed = []
    for line in scene['lines']:
        timed.append(f"{line['start']:g}秒 {line['speaker']}：“{line['text']}”")
    prompt = '\n'.join([guide, plan['continuity'], scene['camera'], '对白时间表：' + ' '.join(timed)])
    return dict(duration=scene['duration'], ratio=ratio, prompt=prompt)


def planner_input(text, prompt, scenes, ratio='9:16'):
    user=json.dumps(dict(source=text,scenes=scenes,direction=prompt,aspectRatio=ratio),ensure_ascii=False)
    return dict(model='deepseek-v4-flash',messages=[
        dict(role='system',content=(SKILL/'SKILL.md').read_text().split('---',2)[-1]),
        dict(role='user',content=user)])


def directed_plan(out, scenes, text):
    try:
        def field(obj,name,limit):
            val=obj[name]
            if not isinstance(val,str) or not val.strip() or len(val)>limit:raise ValueError
            return val.strip()
        if len(out['shots'])!=len(scenes):raise ValueError
        for s,shot in zip(scenes,out['shots']):
            s.update(name=field(shot,'name',60),camera=field(shot,'camera',800))
        cast=field(out,'cast',2000)
        continuity=field(out,'continuity',800)
        return dict(title=field(out,'title',100),cast=cast,
                    continuity=continuity,scenes=scenes,
                    keywords=[k for k in out.get('keywords',[]) if isinstance(k,str) and k and k in text][:16])
    except (KeyError,IndexError,TypeError,ValueError,AttributeError):
        raise RuntimeError('分镜 JSON 不完整，未提交图片和视频。') from None
