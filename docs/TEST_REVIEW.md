# Актуальность тестов до изменения CI

Решение Boozy после #738: сначала пройти **весь набор по частям**, затем проектировать выбор по задачам, зависимостям и необходимым общим гарантиям. Все 52 файла ядра не обязательный минимум. Анализ тоже входит во время проверки. [Предыдущий аудит](TEST_AUDIT_PLAN.md) был точечным; прежние кандидаты на удаление не решение для этого обхода.

## Как продолжать

Реестр ниже — начальная выборка из Git, не счётчик тестовых случаев. Перед завершением сверить с актуальным деревом, обнаружением pytest, командами workflows, отдельными скриптами и вложенными наборами. По каждому файлу проверить назначение групп и отдельных утверждений, живой потребитель или совместимость, подмены, дубли и пробелы. Различать «прошёл», «пропущен», «ловит поломку», «привязан к реализации», «требует решения владельца». Ставить отметку только за разбор всего файла, не за импорт или зелёный запуск. Не запускать живые отправители. Не менять тесты и фильтр на этапе оценки.

Очередь крупных блоков: общение, меню, ИИ и медиа → права, хранение, игры → производство и студия → RAID, Android и Снежки → лаборатория, инструменты, документация и сам CI. Смешанные файлы учитывать один раз, связи отмечать у обеих задач.

## Первая контрольная задача: музыка (07)

[Обработчик](../handlers/music.py) и `tests/test_music.py`: все 17 тестов прошли. 2 проверяют длительность; 3 — разбор поиска и сбои; 2 — параметры и сбой загрузки; 4 — пустой запрос, представление результатов, резерв исходного текста и отсутствие выдачи; 6 — чужой выбор, отсутствующую сессию, успех, отсутствие файла, отказ Telegram и команду без аргументов. Группы относятся к действующей функции. Отсутствующая сессия не проверяет истечение по времени. Команда без аргументов проверяет передачу пустой строки, не сам ответ. Строгое равенство всего словаря настроек поиска может мешать безвредному добавлению опций.

Проверка чувствительности: в отдельном процессе заменяли по одной строке функции в памяти, запускали все 17 через unittest и возвращали оригинал. `yt-dlp`, сеть и Telegram подменены. Исходники не менялись.

| Искусственная поломка | Сколько тестов упало | Что следует |
|---|---:|---|
| Всегда брать первый трек вместо выбранного индекса | 0 | Нужен выбор второго трека с проверкой URL и метаданных. |
| `extract_info(download=False)` вместо загрузки | 0 | Проверять факт запроса скачивания, а не только путь из заглушки. |
| Подставить `/not-temp` вместо временного каталога | 0 | Шаблон сравнивают с его собственной директорией. Нужен независимый эталон. |
| Убрать удаление после отправки | 2 | Защищены успех и отказ Telegram. |
| Убрать HTML-экранирование названия | 1 | Проверка оформления чувствительна. |

Смежные проверки, не весь файл: `test_response_choice` (не открывать выбор формата) и `test_outgoing_voice` (музыкальное намерение без автоголоса) прошли. В `test_user_menu`, `test_voice_bot_reply` и `test_outgoing_voice` по одному пропуску без MongoDB. Повторить с настоящей тестовой БД. Эти проверки защищают маршрутизацию, а не скачивание. Отдельно сверить [нормализацию](../ai_music_query.py), поведение при двух одновременных выборах и границу реальной доступности SoundCloud. Пять подмен — примеры, не процент покрытия и не обнаруженные дефекты бота.

## Реестр по файлам

### tests (175)

- [ ] `tests/test_anachronism.py`
- [ ] `tests/test_article_fetch.py`
- [ ] `tests/test_article_images.py`
- [ ] `tests/test_background.py`
- [ ] `tests/test_beholder_render.py`
- [ ] `tests/test_bender_clip.py`
- [ ] `tests/test_bender_fallback_integration.py`
- [ ] `tests/test_bender_media_history.py`
- [ ] `tests/test_bender_queue.py`
- [ ] `tests/test_bender_tone.py`
- [ ] `tests/test_bender_worker_client.py`
- [ ] `tests/test_bulletin_animation.py`
- [ ] `tests/test_bulletin_concept_screen.py`
- [ ] `tests/test_bulletin_dialogue_audio.py`
- [ ] `tests/test_bulletin_fallback.py`
- [ ] `tests/test_bulletin_foundation.py`
- [ ] `tests/test_bulletin_full_video_delivery.py`
- [ ] `tests/test_bulletin_layered_video.py`
- [ ] `tests/test_bulletin_manual_video.py`
- [ ] `tests/test_bulletin_multi_video.py`
- [ ] `tests/test_bulletin_owner_end_to_end.py`
- [ ] `tests/test_bulletin_pipeline.py`
- [ ] `tests/test_bulletin_preflight.py`
- [ ] `tests/test_bulletin_queue.py`
- [ ] `tests/test_bulletin_remote_animation.py`
- [ ] `tests/test_bulletin_video_candidate.py`
- [ ] `tests/test_bulletin_video_cut.py`
- [ ] `tests/test_bulletin_video_insert_motion.py`
- [ ] `tests/test_bulletin_video_pipeline.py`
- [ ] `tests/test_bulletin_video_regressions.py`
- [ ] `tests/test_bulletin_video_remarks.py`
- [ ] `tests/test_bulletin_video_timing_plan.py`
- [ ] `tests/test_bulletin_video_worker_integration.py`
- [ ] `tests/test_bulletin_wide_screen.py`
- [ ] `tests/test_bulletin_worker.py`
- [ ] `tests/test_cigar_rig.py`
- [ ] `tests/test_coin_drop_render.py`
- [ ] `tests/test_coin_render.py`
- [ ] `tests/test_collect_news.py`
- [ ] `tests/test_combined_effects.py`
- [ ] `tests/test_deploy_news_trial.py`
- [ ] `tests/test_deploy_scripts.py`
- [ ] `tests/test_desk_ticker.py`
- [ ] `tests/test_direct_photo.py`
- [ ] `tests/test_documentation.py`
- [ ] `tests/test_dynamic_sign.py`
- [ ] `tests/test_editor_client.py`
- [ ] `tests/test_editorial_queue.py`
- [ ] `tests/test_feedback.py`
- [ ] `tests/test_flask_eye_render.py`
- [ ] `tests/test_flask_render.py`
- [ ] `tests/test_game_stats.py`
- [ ] `tests/test_gemini_tts.py`
- [ ] `tests/test_general_auto.py`
- [ ] `tests/test_general_bulletin_selection.py`
- [ ] `tests/test_general_cycle.py`
- [ ] `tests/test_general_editorial.py`
- [ ] `tests/test_general_end_to_end.py`
- [ ] `tests/test_general_news.py`
- [ ] `tests/test_general_news_panel.py`
- [ ] `tests/test_general_reserve.py`
- [ ] `tests/test_general_scout.py`
- [ ] `tests/test_general_source_diversity.py`
- [ ] `tests/test_general_translation.py`
- [ ] `tests/test_health_monitor.py`
- [ ] `tests/test_hedgehog_demo.py`
- [ ] `tests/test_hedgehog_render.py`
- [ ] `tests/test_help_and_gossip_independence.py`
- [ ] `tests/test_image_providers.py`
- [ ] `tests/test_live_trial.py`
- [ ] `tests/test_markdown_safe.py`
- [ ] `tests/test_media_tools.py`
- [ ] `tests/test_menu_locale_drafts.py`
- [ ] `tests/test_message_retention.py`
- [ ] `tests/test_multi_gaze_demo.py`
- [x] `tests/test_music.py`
- [ ] `tests/test_news_bender_run.py`
- [ ] `tests/test_news_end_to_end.py`
- [ ] `tests/test_news_image_vision.py`
- [ ] `tests/test_news_images.py`
- [ ] `tests/test_news_intake.py`
- [ ] `tests/test_news_owner_panel.py`
- [ ] `tests/test_news_queue.py`
- [ ] `tests/test_news_scheduler.py`
- [ ] `tests/test_news_sources.py`
- [ ] `tests/test_news_worker.py`
- [ ] `tests/test_news_worker_client.py`
- [ ] `tests/test_news_workflow_foundation.py`
- [ ] `tests/test_outgoing_voice.py`
- [ ] `tests/test_owner_bulletin.py`
- [ ] `tests/test_owner_bulletin_admission.py`
- [ ] `tests/test_owner_bulletin_direct_panel.py`
- [ ] `tests/test_owner_bulletin_panel.py`
- [ ] `tests/test_owner_bulletin_sources.py`
- [ ] `tests/test_owner_bulletin_video_review.py`
- [ ] `tests/test_owner_control_panel.py`
- [ ] `tests/test_owner_daily.py`
- [ ] `tests/test_owner_discovery.py`
- [ ] `tests/test_owner_drafts.py`
- [ ] `tests/test_owner_legacy_news.py`
- [ ] `tests/test_owner_manual_media.py`
- [ ] `tests/test_owner_navigation.py`
- [ ] `tests/test_owner_news_actions.py`
- [ ] `tests/test_owner_news_trial.py`
- [ ] `tests/test_owner_panel_status_navigation.py`
- [ ] `tests/test_owner_post_sender.py`
- [ ] `tests/test_owner_program.py`
- [ ] `tests/test_owner_tools_panel.py`
- [ ] `tests/test_owner_video_media.py`
- [ ] `tests/test_owner_video_sender.py`
- [ ] `tests/test_pai_mei.py`
- [ ] `tests/test_paper_bridge.py`
- [ ] `tests/test_paper_shadow.py`
- [ ] `tests/test_pipeline_gemini.py`
- [ ] `tests/test_pole_chudes.py`
- [ ] `tests/test_pyramid_render.py`
- [ ] `tests/test_raid_api.py`
- [ ] `tests/test_raid_daily_rivals.py`
- [ ] `tests/test_raid_leaderboard_rivals.py`
- [ ] `tests/test_raid_picnic.py`
- [ ] `tests/test_raid_player_stats.py`
- [ ] `tests/test_random_guest_demo.py`
- [ ] `tests/test_random_guest_render.py`
- [ ] `tests/test_reports_persona_selection.py`
- [ ] `tests/test_response_choice.py`
- [ ] `tests/test_review_delivery.py`
- [ ] `tests/test_scene_pipeline_integration.py`
- [ ] `tests/test_scripted_reactions.py`
- [ ] `tests/test_search_api.py`
- [ ] `tests/test_search_images.py`
- [ ] `tests/test_send_bulletin_preview.py`
- [ ] `tests/test_sign_deploy.py`
- [ ] `tests/test_single_story_studio.py`
- [ ] `tests/test_smoke_layer_render.py`
- [ ] `tests/test_smoke_pipeline.py`
- [ ] `tests/test_smoke_render.py`
- [ ] `tests/test_snowball_achievements.py`
- [ ] `tests/test_snowball_api.py`
- [ ] `tests/test_snowball_art.py`
- [ ] `tests/test_snowball_boycott.py`
- [ ] `tests/test_snowball_cleanup.py`
- [ ] `tests/test_snowball_core.py`
- [ ] `tests/test_snowball_effect_messages.py`
- [ ] `tests/test_snowball_handlers.py`
- [ ] `tests/test_snowball_miniapp.py`
- [ ] `tests/test_snowball_onboarding.py`
- [ ] `tests/test_snowball_owner_panel.py`
- [ ] `tests/test_snowball_service.py`
- [ ] `tests/test_snowball_store.py`
- [ ] `tests/test_snowball_uk_draft.py`
- [ ] `tests/test_social_rp.py`
- [ ] `tests/test_story_audio.py`
- [ ] `tests/test_story_editor.py`
- [ ] `tests/test_story_pipeline.py`
- [ ] `tests/test_story_review.py`
- [ ] `tests/test_suite_split.py`
- [ ] `tests/test_telegram_error_codes.py`
- [ ] `tests/test_telegram_post.py`
- [ ] `tests/test_telegram_public_source.py`
- [ ] `tests/test_telegram_story_loop_rerender.py`
- [ ] `tests/test_tera_speech.py`
- [ ] `tests/test_tts_audition.py`
- [ ] `tests/test_user_menu.py`
- [ ] `tests/test_vest_reliability.py`
- [ ] `tests/test_video_prototype.py`
- [ ] `tests/test_video_worker.py`
- [ ] `tests/test_viselitsa.py`
- [ ] `tests/test_voice_bot_reply.py`
- [ ] `tests/test_voice_compare.py`
- [ ] `tests/test_voice_deploy.py`
- [ ] `tests/test_voice_history_context.py`
- [ ] `tests/test_voice_settings_permissions.py`
- [ ] `tests/test_voice_studio_integration.py`
- [ ] `tests/test_web_search.py`
- [ ] `tests/test_worker_media_doctor.py`

### expertlab (19)

- [ ] `expertlab/test_attic.py`
- [ ] `expertlab/test_delivery.py`
- [ ] `expertlab/test_duty.py`
- [ ] `expertlab/test_install_attic.py`
- [ ] `expertlab/test_letter.py`
- [ ] `expertlab/test_mailbox_lab.py`
- [ ] `expertlab/test_mirror.py`
- [ ] `expertlab/test_news_snapshot.py`
- [ ] `expertlab/test_paper_lab.py`
- [ ] `expertlab/test_parcel.py`
- [ ] `expertlab/test_post.py`
- [ ] `expertlab/test_report.py`
- [ ] `expertlab/test_shadow_check.py`
- [ ] `expertlab/test_status.py`
- [ ] `expertlab/test_stock.py`
- [ ] `expertlab/test_studio.py`
- [ ] `expertlab/test_verify_vm.py`
- [ ] `expertlab/test_warehouse.py`
- [ ] `expertlab/test_workshop.py`

### miniapp_preview (5)

- [ ] `miniapp_preview/check_build.py`
- [ ] `miniapp_preview/event_template/template.test.mjs`
- [ ] `miniapp_preview/integration.test.cjs`
- [ ] `miniapp_preview/smoke_tests.mjs`
- [ ] `miniapp_preview/test.mjs`

### snowball_miniapp (2)

- [ ] `snowball_miniapp/check_build.py`
- [ ] `snowball_miniapp/test.mjs`

### design (1)

- [ ] `design/mockups/picnic/placement_tool/smoke_dom.mjs`
