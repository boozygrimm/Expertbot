#!/usr/bin/env python3
"""Render the design catalog into index.html; --check reports stale markup.

Readiness means a draft image exists, not that it is a finished game asset.
The 20 catalog IDs and names remain design data, not a game/OTA manifest.
"""
import argparse
import html

from gift_catalog import ROOT, SAMPLES, iter_gifts, load_catalog


PAGE = ROOT / "index.html"
START = "    <!-- BEGIN GENERATED GIFT GALLERY -->"
END = "    <!-- END GENERATED GIFT GALLERY -->"


def render(regions):
    gifts = list(iter_gifts(regions))
    ready = [(region, gift) for region, gift in gifts if gift["ready"]]
    for _, gift in ready:
        for suffix in ("_master.png", ".webp"):
            asset = SAMPLES / f"{gift['id']}{suffix}"
            if not asset.is_file():
                raise FileNotFoundError(f"Draft is marked ready but lacks {asset}")

    complete = len(ready) == len(gifts)
    status = (
        'Состав и внешний вид полного набора согласованы как основа; проверка в игре ещё впереди.'
        if complete else
        'Количество и стиль четырёх первых образцов согласованы. Остальной набор — на оценку.'
    )
    lines = [
        '    <section class="samples" id="samples" data-backdrop="dark" aria-labelledby="samples-title">',
        '      <p class="eyebrow">Пять разных подарков на каждую область</p>',
        f'      <h2 id="samples-title">Подарки: {len(ready)} из {len(gifts)}</h2>',
        f'      <p class="samples-copy">{status} Это не игровой дроп и не готовые ассеты. Все показанные иконки отдельно вырезаны в 192×192 с прозрачным фоном.',
    ]
    if not complete:
        lines[-1] += ' Пунктирные карточки ещё ждут изображения.'
    lines[-1] += '</p>'
    lines.extend([
        '      <div class="backdrop-choices" role="group" aria-label="Фон иконок">',
        '        <button class="choice" type="button" data-backdrop-button="dark" aria-pressed="true">Тёмный фон</button>',
        '        <button class="choice" type="button" data-backdrop-button="light" aria-pressed="false">Светлый фон</button>',
        '      </div>',
    ])
    for region in regions:
        region_id = region["id"]
        region_name = html.escape(region["name_ru"], quote=True)
        region_ready = sum(gift["ready"] for gift in region["gifts"])
        lines.extend([
            f'      <section class="region" aria-labelledby="region-{region_id}">',
            f'        <h3 class="region-title" id="region-{region_id}"><span>{region_name}</span><small>{region_ready} / {len(region["gifts"])} нарисовано</small></h3>',
            '        <div class="sample-grid">',
        ])
        for gift in region["gifts"]:
            gift_id = gift["id"]
            name = html.escape(gift["name_ru"], quote=True)
            status = "ready" if gift["ready"] else "pending"
            lines.append(f'          <article class="sample-card" data-gift-id="{gift_id}" data-status="{status}">')
            if gift["ready"]:
                lines.append(f'            <div class="sample-art"><img src="samples/{gift_id}.webp" width="192" height="192" alt=""></div>')
                label = region_name
            else:
                lines.append('            <div class="sample-art pending-art" aria-hidden="true"><span>•••</span></div>')
                label = "Ожидает изображения"
            lines.extend([
                f'            <div class="sample-label"><small>{label}</small><strong>{name}</strong></div>',
                '          </article>',
            ])
        lines.extend(['        </div>', '      </section>'])
    lines.extend([
        '      <p class="tile-caption">Проба на клетке 48×48 пикселей — для сравнения, не игровое поле.</p>',
        '      <div class="tile-row" aria-label="Готовые образцы на маленьких клетках">',
    ])
    for region, gift in ready:
        name = html.escape(f"{region['name_ru']}: {gift['name_ru']}", quote=True)
        gift_id = gift["id"]
        lines.append(f'        <span class="sample-tile" data-gift-id="{gift_id}"><img src="samples/{gift_id}.webp" width="192" height="192" alt="{name}"></span>')
    lines.extend(['      </div>', '    </section>'])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check without modifying index.html")
    args = parser.parse_args()
    page = PAGE.read_text(encoding="utf-8")
    if page.count(START) != 1 or page.count(END) != 1:
        raise ValueError("Expected one pair of gift gallery markers")
    before, remainder = page.split(START, 1)
    _, after = remainder.split(END, 1)
    generated = before + START + "\n" + render(load_catalog()) + "\n" + END + after
    if args.check:
        if generated != page:
            raise SystemExit("Gift gallery is stale; run render_gift_gallery.py")
        print("Gift gallery matches the catalog.")
    else:
        PAGE.write_text(generated, encoding="utf-8")
        print(f"Wrote {PAGE.relative_to(ROOT.parent.parent)}")


if __name__ == "__main__":
    main()
