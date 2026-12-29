# Карта файлов новостной редакции

Приложение к [инвентаризации](NEWS_INVENTORY.md) на `2de07c4`. Пути в таблицах относительно указанного каталога. Строки — физические строки, включая комментарии. Назначение — первая строка описания модуля, не гарантия актуальности. Потребители — прямые импорты и точные строковые имена модулей (включая `-m`), без тестов. `—` не означает, что файл не нужен: внешние команды, пути, косвенные вызовы и развёртывание проверяются отдельно. Для краткости префиксы `n:` — news_prototype, `v:` — video_prototype, `h:` — handlers.

Решение задаёт пакет миграции и его проверку в основной карте. **К** — кандидат, не разрешение на удаление. **В** включает транзитивные зависимости текущего видео. **З** защищает общую инфраструктуру и несвязанные модули. **С** — объединить приём и отбор. **Л** — вывести старый путь только после замены. **П** — переподключить панель и запуск.

## Корень и handlers

Файл | Строк | Пакет | Назначение | Потребители
---|---:|---|---|---
`app_setup.py` | 381 | П | app setup | h:news_owner_panel, main
`main.py` | 96 | П | main | —
`database.py` | 151 | П | database | ai_logic, app_setup, h:admin_cron, h:admin_panel, h:anachronism, h:audio_transcription, h:auth, h:bender_clip, h:ex_logic, h:feedback, h:game_stats, h:general_news_panel, h:image_gen, h:logger, h:news_intake, h:news_owner_drafts, h:news_owner_panel, h:news_owner_trial, h:owner_bulletin_panel, h:owner_control_panel, h:owner_legacy_news, h:owner_news_actions, h:owner_post_sender, h:owner_tools_panel, h:owner_video_sender, h:pole_chudes, h:raid_public, h:reports, h:response_choice, h:snowball, h:snowball_owner_panel, h:social_rp, h:user_menu, h:viselitsa, h:voice_rec, main, owner_preferences, personas
`bender_queue.py` | 140 | П | Bounded persistent FIFO for Bender video requests. | h:bender_clip, n:live_trial
`bender_worker_client.py` | 293 | П | Client for the experimental video worker (no chat routing or secrets in logs). | h:bender_clip, n:news_worker_client
`handlers/general_news_panel.py` | 853 | П | Owner-only controls for the separate general-news candidates and sources. | app_setup, h:owner_control_panel, h:owner_tools_panel
`handlers/news_intake.py` | 196 | Л | Opt-in owner-only private news intake and digest requests. | app_setup, h:owner_legacy_news, h:owner_tools_panel
`handlers/news_owner_drafts.py` | 1009 | П | Private owner-only news preparation, editing, and explicit approval. | app_setup, h:general_news_panel, h:news_owner_panel, h:owner_news_actions, h:owner_tools_panel, n:general_auto
`handlers/news_owner_panel.py` | 451 | П | Private owner news panel; the group /panel remains separate. | app_setup, h:owner_control_panel
`handlers/news_owner_trial.py` | 126 | П | Opt-in single reviewed news trial, exclusively in the owner's private chat. | app_setup, h:owner_tools_panel
`handlers/owner_bulletin_panel.py` | 890 | П | Owner-only bulletin selection, review and explicitly confirmed rendering. | app_setup, h:general_news_panel, h:news_owner_drafts, h:owner_tools_panel
`handlers/owner_control_panel.py` | 494 | П | Owner's private control panel, separate from per-group /panel settings. | app_setup, h:admin_panel, h:owner_tools_panel
`handlers/owner_legacy_news.py` | 214 | Л | Guided access to the optional, incompatible legacy news intake pipeline. | app_setup, h:owner_tools_panel
`handlers/owner_news_actions.py` | 316 | П | Button-driven review and program assembly, without exposing revision hashes. | app_setup, h:news_owner_drafts
`handlers/owner_post_sender.py` | 983 | П | Owner-only, explicitly confirmed text & photo posting to an approved group from /panel. | app_setup, h:owner_tools_panel
`handlers/owner_tools_panel.py` | 991 | П | Guided owner actions and explicit, one-use confirmations in private chat. | app_setup, h:general_news_panel, h:logger, h:news_owner_panel, h:owner_bulletin_panel, h:owner_legacy_news, h:owner_news_actions, h:owner_post_sender, h:owner_tools_panel, h:owner_video_sender, h:snowball_owner_panel
`handlers/owner_video_sender.py` | 527 | П | Owner-only, explicitly confirmed one-off video delivery to an approved group. | app_setup, h:owner_tools_panel

## news_prototype

Файл | Строк | Пакет | Назначение | Потребители
---|---:|---|---|---
`article_fetch.py` | 310 | С | Bounded HTTPS article extraction for a manually supplied news link. | h:general_news_panel, h:news_owner_drafts, h:owner_bulletin_panel, h:owner_tools_panel, n:bulletin_editor, n:general_attribution, n:general_auto, n:general_bulletin_selection, n:general_discovery, n:general_sources, n:live_trial, n:news_image_fetch, n:news_scheduler, n:owner_bulletin_sources, n:owner_discovery, n:owner_drafts, n:owner_trial, n:telegram_post
`bender_trial.py` | 172 | В | Isolated widescreen presenter trial driven by an existing mono PCM WAV. | n:bulletin_animation, n:bulletin_full_video_trial, n:bulletin_layered_video, n:bulletin_motion_preview, n:bulletin_screen, n:bulletin_video_pipeline, n:bulletin_video_timing_plan, n:combined_trial, n:desk_ticker, n:hedgehog_motion, n:hedgehog_trial, n:podcast_video_trial, n:run_bender_trial, n:run_podcast_video_trial, n:run_soft_teeth_trial, n:sensei_hatch, n:sensei_hatch_trial, n:story_video_insert, n:telegram_story_fullscreen_trial, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`bulletin_animation.py` | 86 | В | Isolated animation layer experiment for the selected bulletin concept. | n:bulletin_layered_video, n:bulletin_motion_preview, n:bulletin_video_insert_trial, n:telegram_story_podcast_trial, v:news_jobs
`bulletin_concept_screen.py` | 72 | В | Isolated screen-placement experiment for the selected studio concept. | n:bulletin_remote_animation, n:bulletin_wide_screen
`bulletin_contract.py` | 105 | В | Validated, bounded worker-side bulletin payload (experimental). | n:bulletin_dialogue_audio, n:bulletin_editor, n:bulletin_full_video_trial, n:bulletin_pipeline, n:bulletin_video_pipeline, n:news_queue, n:owner_bulletin, v:news_jobs
`bulletin_dialogue_audio.py` | 219 | В | One-request-per-news two-speaker audio for the versioned bulletin worker. | n:bulletin_full_dialogue_trial, n:bulletin_pipeline, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`bulletin_duo_cheeky_probe.py` | 38 | К | One-off listening comparison; no worker, queue, database, or video changes. | —
`bulletin_duo_content_probe.py` | 197 | В | Manual two-speaker GenerateContent probe; sends result to owner once. | n:bulletin_duo_cheeky_probe, n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:bulletin_video_insert_trial, n:resend_bulletin_power_preview, n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_loop_rerender, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`bulletin_duo_probe.py` | 239 | К | Isolated one-request, two-voice audio probe; not connected to the bot/worker. | —
`bulletin_editor.py` | 246 | В | Contract for one owner-reviewed, concise multi-news bulletin. | n:editor_client, n:owner_bulletin, n:owner_bulletin_sources
`bulletin_fallback.py` | 53 | В | Clearly fictional studio cards for stories without approved imagery. | n:bulletin_wide_screen, v:news_jobs
`bulletin_full_dialogue_trial.py` | 96 | В | Isolated first stage of a one-off full bulletin trial. | n:bulletin_full_video_trial
`bulletin_full_video_trial.py` | 245 | В | One-off video preview from the already generated bulletin dialogue. | n:bulletin_pipeline, n:bulletin_video_insert_trial, n:bulletin_video_pipeline, n:resend_bulletin_power_preview, n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_loop_rerender, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`bulletin_job.py` | 32 | В | Worker child for one approved versioned bulletin; never sends or publishes. | v:news_jobs
`bulletin_layered_video.py` | 287 | В | Layered bulletin renderer used by the experimental versioned worker. | n:bulletin_full_video_trial, n:bulletin_pipeline, n:bulletin_video_pipeline, n:story_studio_video, n:story_video_insert, n:telegram_story_podcast_trial
`bulletin_limits.py` | 11 | В | Shared protocol bounds, independent of the network/editor dependencies. | n:bulletin_contract, n:bulletin_editor, n:bulletin_video_candidate, n:bulletin_video_timing_plan, n:owner_bulletin, n:owner_bulletin_video_review
`bulletin_manual_media.py` | 84 | В | Bounded owner-supplied bulletin video storage on the worker. | h:owner_tools_panel, n:bulletin_pipeline, n:news_worker_client, n:story_pipeline, v:worker
`bulletin_motion_preview.py` | 101 | К | Produce a silent local animation proof using synthetic timing, not real TTS. | —
`bulletin_pipeline.py` | 135 | В | Isolated experimental renderer for one compact, approved bulletin. | n:bulletin_job
`bulletin_preflight.py` | 61 | В | Read-only offline prerequisites check for the experimental bulletin worker. | n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_loop_rerender, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial, v:deploy_bulletin_cards, v:deploy_bulletin_manual_video, v:deploy_bulletin_update, v:deploy_bulletin_worker, v:deploy_story_studio
`bulletin_recovery_inspect.py` | 138 | В | Read-only inspection of a failed bulletin's saved speech. | —
`bulletin_remote_animation.py` | 109 | В | Approximate button press for the remote in the selected bulletin studio. | n:bulletin_layered_video, n:telegram_story_podcast_trial
`bulletin_screen.py` | 82 | В | Experimental bulletin screen composited behind the flattened presenters. | —
`bulletin_timing.py` | 59 | В | Calculate bulletin section timing and enforce a real five-minute limit. | n:bulletin_dialogue_audio, n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:bulletin_pipeline, n:bulletin_video_pipeline, n:bulletin_video_timing_plan, n:story_studio_video, n:story_video_insert, n:telegram_story_fullscreen_trial, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`bulletin_video_candidate.py` | 143 | В | Prepare a quarantined exact-post video candidate for one reviewed draft. | h:owner_bulletin_panel, n:owner_bulletin_video_review
`bulletin_video_insert_trial.py` | 127 | В | Offline trial: play a local source video on the studio screen without audio. | n:telegram_story_podcast_trial
`bulletin_video_pipeline.py` | 235 | В | Build a real bulletin with one local video using already prepared dialogue. | n:bulletin_pipeline, n:story_video_insert
`bulletin_video_timing_plan.py` | 131 | В | Experimental, offline timing plan for video inserts in a compact bulletin. | n:bulletin_dialogue_audio, n:bulletin_video_pipeline, n:story_video_insert
`bulletin_wide_screen.py` | 66 | В | Static, isolated layer-compositing experiment for the selected studio art. | n:bulletin_animation, n:bulletin_layered_video, n:bulletin_motion_preview, n:bulletin_video_insert_trial, n:telegram_story_podcast_trial, v:news_jobs
`collect_news.py` | 43 | Л | Explicit RSS poll and idempotent Mongo persistence; not scheduled by default. | n:news_scheduler
`combined_trial.py` | 205 | В | One isolated trial: remote, two presenters, fly hatch and framed hedgehog. | n:bulletin_layered_video, n:bulletin_pipeline, n:bulletin_timing, n:bulletin_video_pipeline, n:bulletin_video_timing_plan, n:run_combined_trial, n:story_studio_video, n:story_video, n:story_video_insert, n:telegram_story_fullscreen_trial, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial, n:ticker_trial
`desk_ticker.py` | 76 | В | Prototype a slow amber marquee following the angle of the studio desk. | n:bulletin_layered_video, n:run_ticker_trial, n:story_video, n:telegram_story_podcast_trial, n:ticker_trial, v:news_jobs
`digest_job.py` | 41 | Л | Worker child: assemble previously completed story videos, never generate speech. | v:news_jobs
`digest_video.py` | 65 | В | Local-only sequential digest assembly from existing MP4s, no speech synthesis. | n:digest_job, n:program_job
`editor_client.py` | 307 | В | One bounded request to the bot's existing Gemini text model. | h:news_owner_drafts, h:owner_bulletin_panel, n:live_trial, n:news_scheduler, n:owner_bulletin, n:owner_drafts
`editorial_queue.py` | 71 | Л | Explicit single-step editorial processor, not scheduled or enabled by default. | n:news_scheduler
`general_attribution.py` | 33 | В | Safe spoken attribution for the general-news workflow. | n:owner_drafts, n:story_review
`general_auto.py` | 392 | С | Opt-in bounded background collection and draft preparation for the owner. | app_setup, h:general_news_panel, h:owner_control_panel, h:owner_tools_panel, main
`general_bulletin_selection.py` | 62 | В | Persistent, ordered owner selection from the general news store. | h:general_news_panel
`general_discovery.py` | 153 | С | Unscheduled general-news discovery. No editor, renderer or Telegram sends. | n:general_queue, n:general_sources
`general_editorial.py` | 104 | С | Transparent, conservative hints for general-news selection. | h:general_news_panel, h:owner_control_panel, n:general_auto, n:general_sources
`general_queue.py` | 227 | С | Isolated candidate store for future owner-only editorial automation. | h:general_news_panel, h:owner_tools_panel, n:general_auto
`general_sources.py` | 151 | С | Owner-configurable sources for the future general-news workflow. | h:general_news_panel, h:owner_control_panel, h:owner_tools_panel, n:general_auto, n:general_discovery, n:general_queue
`general_translation.py` | 154 | С | Translate visible general-news headlines, never the source or editorial facts. | h:general_news_panel, n:general_bulletin_selection
`hedgehog_motion.py` | 72 | В | Small, local animation of the existing framed hedgehog; no new character art. | n:combined_trial, n:hedgehog_trial, n:run_combined_trial, n:run_hedgehog_trial, n:run_ticker_trial, n:telegram_story_podcast_trial
`hedgehog_trial.py` | 66 | К | Isolated framed-hedgehog video using the saved podcast audio. | n:run_hedgehog_trial
`image_focus.py` | 20 | В | Validated normalized rectangles for optional news-image detail views. | n:image_vision, n:news_image_codec, n:news_picture, n:owner_drafts, n:story_audio
`image_vision.py` | 56 | В | One bounded Gemini image analysis for an owner-reviewed news draft. | h:news_owner_drafts, n:owner_drafts
`live_trial.py` | 273 | Л | Explicit, phased single-news trial; no scheduler, channel or group posting. | —
`manual_news.py` | 33 | Л | Validate a manually supplied story for a future private bot handler. | h:news_intake, h:owner_tools_panel
`media_tools.py` | 63 | З | Locate ffmpeg/ffprobe in a worker that runs under systemd. | n:bulletin_pipeline, n:story_pipeline, v:news_jobs, v:worker, v:worker_media_doctor
`news_image_codec.py` | 93 | В | Strict bounded image thumbnail codec shared by bot and worker. | h:news_owner_drafts, h:owner_bulletin_panel, n:bulletin_concept_screen, n:bulletin_motion_preview, n:bulletin_screen, n:bulletin_wide_screen, n:image_vision, n:news_image_fetch, n:news_picture, n:owner_bulletin_sources, n:owner_drafts, n:story_audio, n:story_pipeline
`news_image_fetch.py` | 51 | В | Fetch bounded public images with validated DNS, without credentials. | h:general_news_panel, h:news_owner_drafts, h:owner_bulletin_panel, h:owner_news_actions, h:owner_tools_panel, n:general_auto
`news_picture.py` | 117 | В | One optional, bounded source-picture cutaway inside the television screen. | n:story_studio_video, n:story_video, n:story_video_insert
`news_queue.py` | 250 | В | Low-priority news dispatch while the existing media queue lease is held. | h:news_intake, h:owner_legacy_news, main, n:editorial_queue, n:live_trial, n:owner_bulletin_admission, n:owner_trial
`news_scheduler.py` | 49 | С | Optional, separately gated poll and editorial steps for the bot scheduler. | app_setup, h:general_news_panel, n:general_auto
`news_sources.py` | 162 | С | Isolated, opt-in RSS/Atom discovery; not scheduled or connected to the bot. | n:collect_news, n:general_auto, n:general_discovery, n:manual_news, n:owner_discovery
`news_worker_client.py` | 268 | В | Explicit news worker client; no Telegram upload or automatic retry of POST. | app_setup, h:news_owner_drafts, h:news_owner_trial, h:owner_control_panel, h:owner_legacy_news, h:owner_tools_panel, main, n:live_trial, n:news_queue, n:owner_trial
`owner_bulletin.py` | 348 | В | Owner bulletin preparation and snapshots, without rendering or dispatch. | h:owner_bulletin_panel, h:owner_tools_panel, n:bulletin_video_candidate, n:owner_bulletin_admission, n:owner_bulletin_manual_video, n:owner_bulletin_sources, n:owner_bulletin_video_review
`owner_bulletin_admission.py` | 150 | В | Owner-confirmed, fail-closed admission of one reviewed bulletin. | h:owner_bulletin_panel
`owner_bulletin_manual_video.py` | 34 | В | Attach the owner's specifically uploaded and confirmed video fragment. | h:owner_tools_panel
`owner_bulletin_sources.py` | 228 | В | Collect selected sources for a single bulletin, without per-story editors. | h:owner_bulletin_panel, h:owner_tools_panel
`owner_bulletin_video_review.py` | 149 | В | One explicitly confirmed owner-only source-video preview, never a render. | h:owner_bulletin_panel
`owner_daily.py` | 239 | С | Owner-only daily news collection and one private briefing at 03:00 Moscow. | app_setup, h:news_owner_drafts, h:news_owner_panel, h:owner_bulletin_panel, h:owner_control_panel, n:owner_trial
`owner_discovery.py` | 269 | С | Owner-triggered discovery from a fixed set of public feeds and one channel. | h:news_owner_drafts, h:news_owner_panel, n:general_discovery, n:general_queue, n:owner_daily
`owner_drafts.py` | 708 | В | Owner-only, opt-in draft/review workflow with explicit render approval. | h:general_news_panel, h:news_owner_drafts, h:news_owner_panel, h:owner_bulletin_panel, h:owner_news_actions, h:owner_tools_panel, n:general_queue, n:owner_bulletin, n:owner_bulletin_admission, n:owner_bulletin_video_review, n:owner_program, n:story_review
`owner_program.py` | 117 | Л | Owner-reviewed snapshots of several drafts, approved together as one job. | h:news_owner_drafts, h:news_owner_panel, h:owner_bulletin_panel, h:owner_news_actions, h:owner_tools_panel, n:owner_bulletin
`owner_trial.py` | 310 | В | Single, manually reviewed trial admitted by the owner through the bot. | app_setup, h:general_news_panel, h:news_owner_drafts, h:news_owner_panel, h:news_owner_trial, h:owner_bulletin_panel, h:owner_control_panel, h:owner_news_actions, h:owner_tools_panel, main, n:general_auto, n:owner_bulletin_admission, n:owner_daily, n:owner_drafts, n:owner_program
`podcast_audio_trial.py` | 144 | В | One-off two-voice podcast audition on InstaBox; not a production feature. | n:bulletin_dialogue_audio, n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:bulletin_motion_preview, n:bulletin_timing, n:bulletin_video_insert_trial, n:bulletin_video_timing_plan, n:podcast_video_trial, n:resend_bulletin_power_preview, n:start_podcast_audio_trial, n:story_audio, n:story_video_insert, n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_loop_rerender, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`podcast_video_trial.py` | 142 | В | Render a two-speaker visual trial from the previously saved podcast audio. | n:bulletin_dialogue_audio, n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:bulletin_layered_video, n:bulletin_motion_preview, n:bulletin_pipeline, n:bulletin_timing, n:bulletin_video_pipeline, n:combined_trial, n:hedgehog_trial, n:run_combined_trial, n:run_hedgehog_trial, n:run_podcast_video_trial, n:run_sensei_hatch_trial, n:run_ticker_trial, n:sensei_hatch_trial, n:story_audio, n:story_studio_video, n:story_video, n:story_video_insert, n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial
`press_trial.py` | 142 | В | Offline transition sketch with a tentative finger press and synthetic clicks. | n:combined_trial
`program_job.py` | 47 | Л | One approved owner program: render stories in order, then assemble one MP4. | v:news_jobs
`resend_bulletin_power_preview.py` | 52 | К | Send the already rendered power-animation preview once after owner review. | —
`review_delivery.py` | 86 | В | One opt-in owner-only review delivery, never a channel publication. | app_setup, n:live_trial
`run_bender_trial.py` | 110 | В | Run one isolated Algenib presenter trial on InstaBox and send it once. | n:bulletin_job, n:live_trial, n:podcast_audio_trial, n:program_job, n:run_combined_trial, n:run_hedgehog_trial, n:run_podcast_video_trial, n:run_sensei_hatch_trial, n:run_soft_teeth_trial, n:run_ticker_trial, n:sensei_audition, n:start_bender_trial, n:story_audio, n:story_pipeline
`run_combined_trial.py` | 64 | К | Render the combined experiment from saved dialogue and send once to the test chat. | n:start_combined_trial
`run_hedgehog_trial.py` | 63 | К | Render the hedgehog experiment from saved dialogue and send once to the test chat. | n:start_hedgehog_trial
`run_podcast_video_trial.py` | 75 | К | Re-use a saved podcast audition for an isolated video, then send it once. | n:run_combined_trial, n:run_hedgehog_trial, n:run_sensei_hatch_trial, n:run_ticker_trial, n:start_podcast_video_trial
`run_sensei_hatch_trial.py` | 63 | К | Render the hatch experiment from saved dialogue and send once to the test chat. | n:start_sensei_hatch_trial
`run_soft_teeth_trial.py` | 78 | К | Re-render the latest successful presenter WAV with the softer mouth. | n:start_soft_teeth_trial
`run_ticker_trial.py` | 65 | К | Render the desk ticker experiment from saved dialogue and send once to the test chat. | n:start_ticker_trial
`send_bulletin_preview.py` | 89 | В | One-off InstaBox delivery of the silent bulletin preview to the owner. | n:bulletin_duo_content_probe, n:bulletin_full_video_trial
`send_press_trial.py` | 79 | В | One-off delivery of the pre-rendered trial to the previously used test chat. | n:live_trial, n:podcast_audio_trial, n:run_bender_trial, n:run_combined_trial, n:run_hedgehog_trial, n:run_podcast_video_trial, n:run_sensei_hatch_trial, n:run_soft_teeth_trial, n:run_ticker_trial, n:sensei_audition
`sensei_audition.py` | 102 | К | Isolated Gemini voice audition for the cyber-sensei; manual InstaBox run. | n:start_sensei_audition
`sensei_hatch.py` | 120 | В | Experimental layer animation for the cyber-sensei's hinged skull cap. | n:combined_trial, n:run_combined_trial, n:run_sensei_hatch_trial, n:run_ticker_trial, n:sensei_hatch_trial, n:telegram_story_podcast_trial
`sensei_hatch_trial.py` | 86 | В | Isolated fly-in-the-sensei-head video using the saved podcast audio. | n:combined_trial, n:run_sensei_hatch_trial, n:telegram_story_podcast_trial
`start_bender_trial.py` | 66 | К | Fetch integrity-checked trial files and run the isolated InstaBox demo. | —
`start_combined_trial.py` | 78 | К | Fetch verified trial files and render the the combined studio trial from saved dialogue. | —
`start_hedgehog_trial.py` | 73 | К | Fetch verified trial files and render the saved two-voice recording with a moving hedgehog. | —
`start_podcast_audio_trial.py` | 52 | К | Fetch verified trial files and run the isolated two-voice audio demo. | —
`start_podcast_video_trial.py` | 70 | К | Fetch verified trial files and render the existing two-voice recording. | —
`start_sensei_audition.py` | 52 | К | Download verified files and run a manual cyber-sensei voice audition. | —
`start_sensei_hatch_trial.py` | 74 | К | Fetch verified trial files and render the saved two-voice recording with a fly. | —
`start_soft_teeth_trial.py` | 67 | К | Fetch verified trial files and rerender the saved InstaBox speech. | —
`start_ticker_trial.py` | 81 | К | Fetch verified trial files and render the studio ticker trial from saved dialogue. | —
`story_audio.py` | 115 | В | Explicit, isolated Gemini TTS preparation for a reviewed local story script. | n:bulletin_contract, n:bulletin_recovery_inspect, n:editorial_queue, n:live_trial, n:news_queue, n:owner_drafts, n:owner_trial, n:story_editor, n:story_pipeline, n:telegram_story_podcast_trial, v:news_jobs
`story_editor.py` | 249 | В | Draft contract for a news story, independent of a particular LLM provider. | h:news_owner_drafts, n:bulletin_editor, n:editor_client, n:editorial_queue, n:live_trial, n:owner_drafts
`story_pipeline.py` | 95 | В | Run one explicit local script through voice and widescreen rendering. | n:bulletin_pipeline, n:digest_job, n:program_job, v:news_jobs, v:worker
`story_review.py` | 216 | В | Independent, bounded source-to-script review; never a fact-certification. | h:general_news_panel, h:news_owner_drafts, n:general_auto
`story_studio_video.py` | 36 | В | Render a single approved story in the bulletin studio, with existing audio. | n:story_pipeline, v:news_jobs
`story_video.py` | 94 | В | Offline renderer for an explicitly prepared two-speaker news story. | n:story_pipeline, n:story_studio_video, n:story_video_insert
`story_video_insert.py` | 121 | В | Insert one reviewed video fragment into a single-story studio render. | n:story_pipeline
`telegram_post.py` | 372 | С | Read the exact public Telegram post from its unauthenticated web widget. | n:article_fetch, n:bulletin_editor, n:general_attribution, n:general_bulletin_selection, n:news_image_fetch, n:owner_bulletin_sources, n:owner_drafts
`telegram_public_source.py` | 370 | В | Bounded public Telegram post and video acquisition, independent of workers. | n:article_fetch, n:bulletin_contract, n:bulletin_layered_video, n:bulletin_manual_media, n:bulletin_pipeline, n:bulletin_video_candidate, n:bulletin_video_pipeline, n:story_video_insert, v:worker
`telegram_story_continuous_trial.py` | 103 | К | Rerender the owner overlay trial with one continuous video timeline. | —
`telegram_story_fullscreen_trial.py` | 148 | В | Owner-only trial: switch the outer TV to the post video with original audio. | n:telegram_story_overlay_trial
`telegram_story_loop_rerender.py` | 97 | К | One-off rerender of post 7266 from its saved dialogue, no TTS or worker job. | —
`telegram_story_overlay_trial.py` | 256 | В | Owner-only trial: a brief full-TV video with comments over the source audio. | n:bulletin_video_pipeline, n:telegram_story_continuous_trial
`telegram_story_podcast_trial.py` | 387 | В | One-off owner preview of the approved Telegram story; not a worker pipeline. | n:telegram_story_continuous_trial, n:telegram_story_fullscreen_trial, n:telegram_story_loop_rerender, n:telegram_story_overlay_trial
`telegram_video_source_probe.py` | 268 | В | One-off, bounded probe of the source video of one public Telegram post. | n:telegram_public_source
`ticker_trial.py` | 28 | К | Combined isolated studio video with a sample scrolling desk ticker. | n:run_ticker_trial
`transition_trial.py` | 185 | В | Isolated, silent television-transition sketch; no network or bot integration. | n:combined_trial, n:press_trial

## video_prototype

Файл | Строк | Пакет | Назначение | Потребители
---|---:|---|---|---
`__init__.py` | 1 | З | Manual video-note proof of concept, separate from the production bot. | —
`beholder_demo.py` | 42 | З | One-off beholder test with existing audio, sent directly to the test chat. | —
`beholder_render.py` | 88 | З | Isolated trial: a small monster moves inside the left green flask. | v:beholder_demo, v:combined_effects_render, v:gaze_trial_render, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render
`cigar_demo.py` | 48 | З | Generate and directly send a single experimental smoking-gesture clip. | —
`cigar_rig.py` | 147 | З | Experimental cutout arm rig for the approved robot artwork, not production. | v:cigar_demo
`coin_demo.py` | 42 | З | One-off coin test with existing audio, sent directly to the test chat. | —
`coin_drop_demo.py` | 42 | З | One-off longer coin drop test with existing audio, sent directly to the test chat. | —
`coin_drop_render.py` | 54 | З | Trial: a spinning coin falls all the way out of the circular picture. | v:coin_drop_demo, v:random_guest_render
`coin_render.py` | 67 | З | Isolated trial: a spinning gold coin drops beside Bender's dollar pendant. | v:coin_demo, v:coin_drop_render
`combined_effects_demo.py` | 52 | З | Render all experimental effects with the existing WAV and Telegram photo. | —
`combined_effects_render.py` | 35 | З | Temporary all-at-once visual trial, not a random production scheduler. | v:combined_effects_demo
`deploy_bulletin_cards.py` | 376 | В | Guarded bulletin worker update for the observed InstaBox installation. | —
`deploy_bulletin_manual_video.py` | 385 | В | Guarded manual-video bulletin update for the observed InstaBox installation. | —
`deploy_bulletin_update.py` | 309 | В | Guarded bulletin worker update for the observed InstaBox installation. | —
`deploy_bulletin_worker.py` | 303 | В | Guarded single-host bulletin worker switch; does not touch bot settings or jobs. | —
`deploy_news_trial.py` | 292 | В | Guarded, single-machine switch for the owner-only news trial on InstaBox. | —
`deploy_sign_worker.py` | 128 | З | Switch the known InstaBox worker drop-in to a tested version, with rollback. | v:deploy_voice_worker
`deploy_story_studio.py` | 389 | В | Guarded single-story studio update for the observed InstaBox installation. | —
`deploy_voice_worker.py` | 194 | З | Switch the known InstaBox worker to a tested checkout, with rollback. | —
`dynamic_sign.py` | 116 | З | Prepare an optional, bounded typewriter sign on the approved scene. | v:random_guest_render
`edge_long_trial.py` | 132 | З | One-off Edge voice comparison: synthesize small parts on InstaBox, then join locally. | —
`fallback_trial.py` | 97 | З | Isolated fallback trial using an existing MP4; never touches the running service. | —
`flask_demo.py` | 42 | З | One-off flask test with existing audio, sent directly to the test chat. | —
`flask_eye_demo.py` | 42 | З | One-off flask eye test with existing audio, sent directly to the test chat. | —
`flask_eye_render.py` | 57 | З | A separate trial: an eye briefly rises in the purple flask and looks right. | v:flask_eye_demo
`flask_render.py` | 92 | З | Isolated trial: glowing bubbles inside the purple laboratory flask. | v:beholder_render, v:coin_render, v:combined_effects_render, v:flask_demo, v:flask_eye_render, v:pyramid_render, v:random_guest_render
`gaze_planner.py` | 58 | З | A small, testable planner for looks toward actually visible guests. | v:guest_planner, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render
`gaze_trial_demo.py` | 42 | З | One-off gaze test with existing audio, sent directly to the test chat. | —
`gaze_trial_render.py` | 93 | З | Separate trial: Bender looks toward the creature in the green flask. | v:gaze_trial_demo, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render
`gemini_tts.py` | 149 | З | Bounded Gemini TTS attempts for the InstaBox video pipeline. | n:bulletin_dialogue_audio, n:bulletin_duo_content_probe, n:bulletin_duo_probe, n:bulletin_full_dialogue_trial, n:bulletin_full_video_trial, n:podcast_audio_trial, n:run_bender_trial, n:sensei_audition, n:story_audio, n:telegram_story_overlay_trial, n:telegram_story_podcast_trial, v:pipeline, v:sign_trial
`guest_planner.py` | 120 | З | Deterministic per-video guest selection and visibility-bound gaze planning. | v:random_guest_demo, v:random_guest_render, v:sign_trial
`hedgehog_demo.py` | 56 | З | One-off hedgehog test: Tera speech, experimental render, direct Telegram send. | —
`hedgehog_render.py` | 128 | З | Isolated trial: a hedgehog runs behind the robot and the sign on the table. | v:combined_effects_render, v:hedgehog_demo, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render
`livliv_demo.py` | 306 | З | Experimental LivLiv video-note demo. It never touches the running worker. | —
`livliv_probe.py` | 131 | З | Isolated LivLiv player smoke test. Does not change or run the worker. | v:livliv_demo
`mouth_trial_demo.py` | 42 | З | One-off mouth test with existing audio, sent directly to the test chat. | —
`mouth_trial_render.py` | 105 | З | Isolated experiment: faster loudness response, never changes production renderer. | v:coin_drop_render, v:gaze_trial_render, v:mouth_trial_demo, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render, v:sign_trial
`multi_gaze_demo.py` | 63 | З | Synthesize a fresh test phrase, render the multi-guest gaze trial, and send it. | —
`multi_gaze_render.py` | 57 | З | Trial of planned glances toward multiple overlapping guests, not production. | v:multi_gaze_demo
`news_jobs.py` | 451 | В | Opt-in news jobs sharing the existing video worker's single execution slot. | n:bulletin_duo_content_probe, n:bulletin_duo_probe, n:bulletin_full_dialogue_trial, n:bulletin_job, n:bulletin_preflight, n:bulletin_recovery_inspect, n:digest_job, n:news_queue, n:news_worker_client, n:owner_trial, n:program_job, n:story_pipeline, v:worker
`pai_mei_demo.py` | 74 | З | One-off cameo from a Telegram photo and existing audio; does not touch the worker. | —
`pai_mei_render.py` | 107 | З | One-off Pai Mei cameo, layered over the approved smoke render. | v:combined_effects_render, v:multi_gaze_render, v:pai_mei_demo, v:random_guest_render, v:scripted_reaction_render
`pipeline.py` | 247 | З | Local, manual proof of concept: speech -> video -> Telegram storage -> chat. | v:beholder_demo, v:cigar_demo, v:coin_demo, v:coin_drop_demo, v:combined_effects_demo, v:fallback_trial, v:flask_demo, v:flask_eye_demo, v:gaze_trial_demo, v:hedgehog_demo, v:livliv_demo, v:mouth_trial_demo, v:multi_gaze_demo, v:pai_mei_demo, v:pyramid_demo, v:random_guest_demo, v:scripted_reaction_demo, v:sign_trial, v:smoke_demo, v:smoke_layer_demo, v:voice_compare
`pyramid_demo.py` | 42 | З | One-off pyramid test with existing audio, sent directly to the test chat. | —
`pyramid_render.py` | 74 | З | Separate trial: an illuminated eye-in-pyramid sigil between the flasks. | v:combined_effects_render, v:pyramid_demo, v:random_guest_render
`random_guest_demo.py` | 73 | З | One test: choose guests once, synthesize if needed, render, and send. | —
`random_guest_render.py` | 158 | З | Random-guest renderer for the existing scene, enabled explicitly by the pipeline. | v:random_guest_demo, v:sign_trial
`render.py` | 123 | З | Simple replaceable PNGTuber renderer; run with the Pillow virtual environment. | v:beholder_render, v:cigar_rig, v:coin_drop_render, v:coin_render, v:dynamic_sign, v:flask_eye_render, v:flask_render, v:gaze_trial_render, v:hedgehog_render, v:livliv_demo, v:mouth_trial_render, v:multi_gaze_render, v:pai_mei_render, v:pyramid_render, v:random_guest_render, v:scripted_reaction_render, v:sign_trial, v:smoke_layer_render, v:smoke_render, v:trials.build_typewriter
`scripted_reaction_demo.py` | 94 | З | Two Tera speech chunks with measured cues, then one test video and send. | —
`scripted_reaction_render.py` | 82 | З | Isolated trial: time the guests and glances to two spoken chunks. | v:scripted_reaction_demo
`sign_text.py` | 81 | З | Small, dependency-free contract for optional humorous sign text. | bender_worker_client, h:bender_clip, v:dynamic_sign, v:worker
`sign_trial.py` | 150 | З | Isolated, fixed-text sign trial on the existing random-guest scene. | v:trials.build_typewriter
`smoke_demo.py` | 48 | З | One-off smoke test: Tera speech, experimental render, direct Telegram send. | —
`smoke_layer_demo.py` | 49 | З | One-off smoke test: Tera speech, experimental render, direct Telegram send. | —
`smoke_layer_render.py` | 154 | З | Experiment: clean patch behind separately animated smoke, outside the worker. | v:flask_render, v:hedgehog_render, v:mouth_trial_render, v:pai_mei_render, v:smoke_layer_demo
`smoke_render.py` | 118 | З | Experimental smoke and ember over the existing approved PNGTuber frames. | v:smoke_demo, v:smoke_layer_render
`stress.py` | 22 | З | Narrow pronunciation hints for xVibe; RUAccent handles other words. | —
`tera_speech.py` | 112 | З | TeraTTS synthesis for the experimental video worker, run in its own venv. | —
`trials/build_typewriter.py` | 74 | З | Build fixed-text trial sprites from the approved mockup (not used in production). | —
`tts_audition.py` | 193 | З | Manual InstaBox-only voice auditions; no production worker changes. | v:edge_long_trial
`voice_compare.py` | 78 | З | One-off diagnostic: synthesize once, send the WAV and its video note. | —
`worker.py` | 564 | З | Small, manual-only HTTP worker for video-note experiments. | v:fallback_trial
`worker_media_doctor.py` | 196 | З | Read-only check: can this worker actually render video fragments? | —

## MongoDB: обращения к коллекциям

Статические обращения `db.<имя>` в коде, не выгрузка базы. Включены смежные подтверждения панели.

Имя | Код
---|---
`news_candidates` | app_setup, h:news_intake, h:owner_legacy_news, n:news_scheduler
`news_feed_cursors` | n:news_scheduler
`news_general_attempts` | n:general_auto
`news_general_budget` | n:general_auto
`news_general_bulletin_baskets` | n:general_bulletin_selection, n:general_queue
`news_general_candidates` | h:general_news_panel, h:owner_control_panel, n:general_auto, n:general_bulletin_selection, n:general_queue, n:general_sources, n:general_translation
`news_general_locks` | h:general_news_panel, n:general_auto
`news_general_panel_sessions` | h:general_news_panel
`news_general_sources` | n:general_sources
`news_general_state` | h:general_news_panel, h:owner_control_panel, n:general_auto, n:general_queue
`news_locks` | app_setup, n:news_scheduler
`news_owner_bulletin_video_reviews` | h:owner_bulletin_panel, n:owner_bulletin_video_review
`news_owner_bulletins` | h:owner_bulletin_panel, n:owner_bulletin, n:owner_bulletin_admission, n:owner_bulletin_manual_video, n:owner_bulletin_sources, n:owner_bulletin_video_review
`news_owner_daily_deliveries` | h:news_owner_drafts, h:news_owner_panel, n:owner_daily
`news_owner_daily_items` | h:news_owner_drafts, h:news_owner_panel, n:owner_daily
`news_owner_daily_locks` | app_setup
`news_owner_daily_state` | h:news_owner_drafts, h:news_owner_panel, n:owner_daily, n:owner_trial
`news_owner_discoveries` | n:owner_discovery
`news_owner_drafts` | h:general_news_panel, h:news_owner_drafts, h:news_owner_panel, h:owner_bulletin_panel, h:owner_control_panel, h:owner_news_actions, n:general_queue, n:owner_drafts, n:story_review
`news_owner_panel_sessions` | h:news_owner_panel
`news_owner_programs` | h:news_owner_drafts, h:news_owner_panel, n:owner_program
`news_owner_trial_candidates` | app_setup, n:owner_bulletin_admission, n:owner_program, n:owner_trial
`news_owner_trial_gate` | n:owner_bulletin_admission, n:owner_trial
`news_owner_trial_jobs` | app_setup, h:news_owner_trial, n:owner_bulletin_admission, n:owner_program, n:owner_trial
`news_render_jobs` | app_setup, h:news_intake, h:owner_legacy_news, main, n:news_scheduler
`owner_bulletin_actions` | h:owner_bulletin_panel
`owner_bulletin_cards` | h:owner_bulletin_panel
`owner_bulletin_selections` | h:general_news_panel, h:owner_bulletin_panel, h:owner_tools_panel
`owner_legacy_news_sessions` | h:owner_legacy_news
`owner_news_cards` | h:owner_news_actions
`owner_news_selections` | h:owner_news_actions
`owner_panel_confirmations` | h:owner_tools_panel
`owner_post_confirmations` | h:owner_post_sender
`owner_video_confirmations` | h:owner_video_sender

## Ассеты и документы в каталогах прототипов

Файл | Байт | Прямые упоминания имени в Python (кроме тестов)
---|---:|---
`design/animation/bender_blink_reference.png` | 2441784 | n:bender_trial, n:bulletin_animation, n:podcast_video_trial, n:run_bender_trial, n:run_podcast_video_trial, n:run_soft_teeth_trial, n:start_bender_trial, n:start_combined_trial, n:start_hedgehog_trial, n:start_podcast_video_trial, n:start_sensei_hatch_trial, n:start_soft_teeth_trial, n:start_ticker_trial
`design/animation/bender_closed_reference.png` | 2449784 | n:bender_trial, n:run_bender_trial, n:start_bender_trial
`design/animation/sensei_source_crop.png` | 105155 | —
`design/animation/sensei_talking_crop.png` | 2399150 | n:bulletin_animation
`design/bulletin_fallback_hedgehog.png` | 2550565 | n:bulletin_fallback
`design/bulletin_studio_concept.png` | 6898562 | n:bulletin_concept_screen
`design/layers/bender-concept.png` | 843953 | n:bulletin_wide_screen
`design/layers/sensei-concept.png` | 843969 | n:bulletin_wide_screen
`news_prototype/AUTO_EDITORIAL_PLAN.md` | 51014 | —
`news_prototype/BULLETIN_DEV.md` | 71857 | —
`news_prototype/BULLETIN_PLAN.md` | 9633 | —
`news_prototype/LIVE_TRIAL.md` | 16896 | —
`news_prototype/OWNER_DRAFTS.md` | 47471 | —
`news_prototype/README.md` | 29664 | —
`news_prototype/bender_blink_reference.png` | 2575188 | n:bender_trial, n:bulletin_animation, n:podcast_video_trial, n:run_bender_trial, n:run_podcast_video_trial, n:run_soft_teeth_trial, n:start_bender_trial, n:start_combined_trial, n:start_hedgehog_trial, n:start_podcast_video_trial, n:start_sensei_hatch_trial, n:start_soft_teeth_trial, n:start_ticker_trial
`news_prototype/bender_closed_reference.png` | 2602728 | n:bender_trial, n:run_bender_trial, n:start_bender_trial
`news_prototype/bender_soft_closed.png` | 2594506 | n:bender_trial, n:bulletin_animation, n:podcast_video_trial, n:run_podcast_video_trial, n:run_soft_teeth_trial, n:start_combined_trial, n:start_hedgehog_trial, n:start_podcast_video_trial, n:start_sensei_hatch_trial, n:start_soft_teeth_trial, n:start_ticker_trial
`news_prototype/fly_cockpit.png` | 384812 | n:sensei_hatch, n:start_combined_trial, n:start_sensei_hatch_trial, n:start_ticker_trial
`news_prototype/press_trial.mp4` | 528258 | n:press_trial, n:send_press_trial
`news_prototype/sensei_open_subtle.png` | 2581111 | n:podcast_video_trial, n:run_podcast_video_trial, n:start_combined_trial, n:start_hedgehog_trial, n:start_podcast_video_trial, n:start_sensei_hatch_trial, n:start_ticker_trial
`news_prototype/studio_mockup_corrected.png` | 2621611 | n:bender_trial, n:press_trial, n:run_bender_trial, n:start_bender_trial, n:transition_trial
`news_prototype/studio_mockup_soft.png` | 1611861 | n:bender_trial, n:bulletin_animation, n:hedgehog_motion, n:podcast_video_trial, n:run_podcast_video_trial, n:run_soft_teeth_trial, n:sensei_hatch, n:start_combined_trial, n:start_hedgehog_trial, n:start_podcast_video_trial, n:start_sensei_hatch_trial, n:start_soft_teeth_trial, n:start_ticker_trial
`news_prototype/transition_trial.mp4` | 502617 | n:transition_trial
`video_prototype/README.md` | 41585 | —
`video_prototype/assets/beholder.png` | 180393 | v:beholder_render
`video_prototype/assets/hedgehog.png` | 218299 | n:bulletin_fallback, v:combined_effects_render, v:hedgehog_demo, v:hedgehog_render, v:multi_gaze_render, v:random_guest_render, v:scripted_reaction_render
`video_prototype/assets/sign-blank.png` | 13006 | v:dynamic_sign
`video_prototype/assets/sign-font-LICENSE.txt` | 3857 | —
`video_prototype/assets/sign-font.ttf` | 66172 | n:bulletin_fallback, n:desk_ticker, n:start_ticker_trial, v:dynamic_sign
`video_prototype/trials/sign-preview.jpg` | 621558 | v:sign_trial
`video_prototype/trials/typewriter.png` | 28599 | v:sign_trial, v:trials.build_typewriter

## Проверка перед удалением пакета К

Имя | Упоминания в тестах, документах и других файлах вне К (включая строковые пути)
---|---
`bulletin_duo_cheeky_probe` | —
`bulletin_duo_probe` | news_prototype/BULLETIN_DEV.md
`bulletin_motion_preview` | design/README.md, news_prototype/BULLETIN_DEV.md, tests/test_bulletin_animation.py
`hedgehog_trial` | news_prototype/README.md
`resend_bulletin_power_preview` | docs/TEST_AUDIT_PLAN.md
`run_combined_trial` | news_prototype/README.md
`run_hedgehog_trial` | news_prototype/README.md
`run_podcast_video_trial` | news_prototype/README.md
`run_sensei_hatch_trial` | news_prototype/README.md
`run_soft_teeth_trial` | news_prototype/README.md
`run_ticker_trial` | news_prototype/README.md, tests/test_desk_ticker.py
`sensei_audition` | docs/TEST_AUDIT_PLAN.md, news_prototype/README.md
`start_bender_trial` | —
`start_combined_trial` | —
`start_hedgehog_trial` | —
`start_podcast_audio_trial` | docs/TEST_AUDIT_PLAN.md
`start_podcast_video_trial` | —
`start_sensei_audition` | docs/TEST_AUDIT_PLAN.md
`start_sensei_hatch_trial` | —
`start_soft_teeth_trial` | —
`start_ticker_trial` | —
`telegram_story_continuous_trial` | news_prototype/BULLETIN_DEV.md
`telegram_story_loop_rerender` | news_prototype/BULLETIN_DEV.md, tests/test_telegram_story_loop_rerender.py
`ticker_trial` | docs/TEST_AUDIT_PLAN.md, news_prototype/README.md, tests/_suite_split.py, tests/test_desk_ticker.py
