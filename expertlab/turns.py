"""Lossless candidate exchanges, never infer a speaker from prose alone."""
from bisect import bisect_right
import json
from pathlib import Path
import re
import sqlite3
import sys

from chronicle import timeline

CLOCK = re.compile(r'(?m)^(?:\d+m )?\d+s \| \[time\]\n((?:[01]?\d|2[0-3]):[0-5]\d)\n')
TOOL = re.compile(r'(?m)^(?:Ran commands\n\d+|Edit\n[^\n]+\n\+\n\d+)$')


def exchanges(rows):
    text = ''.join(r['text'] for r in rows)
    starts = [len(text)-r['from_end']-len(r['text']) for r in rows]
    gaps = [len(text)-r['from_end'] for r in rows if r['gap_after']]

    def address(pos):
        i = bisect_right(starts,pos)-1
        return [rows[i]['ref'],pos-starts[i]]

    markers = list(CLOCK.finditer(text))
    begin = boundary = 0
    for marker in [*markers,None]:
        end = marker.end() if marker else len(text)
        if begin < end:
            uncertain = gaps[bisect_right(gaps,boundary-1):bisect_right(gaps,end)]
            item = dict(start=address(begin), gaps=uncertain, text=text[begin:end])
            if begin:
                item['clock'] = previous
            tool = TOOL.search(text, begin, marker.start() if marker else end)
            if begin and not uncertain and tool and tool.start()>begin:
                item['possible_reply'] = address(tool.start())
                item['reply_offset'] = tool.start()-begin
            yield item
        if marker:
            previous = marker[1]
            boundary = marker.start()
        begin = end


if __name__ == '__main__':
    db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro',uri=True)
    for item in exchanges(list(reversed(list(timeline(db,sys.argv[2]))))):
        print(json.dumps(item,ensure_ascii=False))
