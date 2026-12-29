"""JSON boundary for Studio. All provider calls and credentials stay in AMR."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import director


def run(request):
    text = request['script'].strip()
    direction = request.get('direction', '').strip()
    ratio = request.get('aspectRatio', '9:16')
    if ratio not in ('9:16', '16:9'):
        raise ValueError('Invalid video aspect ratio.')
    scenes = request.get('locked')
    if not scenes:
        raise ValueError('Missing script timeline.')
    if 'answer' in request:
        plan = director.directed_plan(request['answer'], scenes, text)
        return dict(**plan, videos=[director.compile_video(plan, scene, ratio) for scene in plan['scenes']])
    req = director.planner_input(text, direction, scenes, ratio)
    system, user = req['messages']
    return dict(model=req['model'], instructions=system['content'], text=user['content'])


if __name__ == '__main__':
    try:
        result = run(json.load(sys.stdin))
    except (ValueError, RuntimeError) as error:
        result = dict(error=str(error))
    print(json.dumps(result, ensure_ascii=False))
