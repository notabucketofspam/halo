# Halo CE Network Protocol Documentation Index

This directory contains the consolidated network protocol specification and numbered reverse-engineering appendices (`01_`–`47_`) for Halo: Combat Evolved (`haloce.exe` / `haloceded.exe`, build 1.0.10 / protocol version `0x261`).

## 3-Pillar Master Specifications

- [HALO_CE_NETWORK_SPEC.md](HALO_CE_NETWORK_SPEC.md) — GT2 transport, GameSpy discovery/CD-key auth, bitstream codecs, all 57 messages (`0x00`–`0x38`), and wire framing.
- [HALO_CE_PHYSICS_SPEC.md](../physics/HALO_CE_PHYSICS_SPEC.md) — 30 Hz biped/vehicle physics, projectile/grenade ballistics, damage knockback impulses, and `sbsp`/`coll` collision geometry.
- [HALO_CE_GAMEPLAY_SPEC.md](../gameplay/HALO_CE_GAMEPLAY_SPEC.md) — Vitality/shields/damage, weapons/headshots/melee/grenades, pickups/powerups, `game_variant` layout, gametypes, multikills/sprees/betrayals, and match lifecycle.

## Numbered RE Appendices (`01_`–`47_`)

- [01_socket_layer.md](01_socket_layer.md) — UDP socket layer & demultiplexing.
- [02_bitstream.md](02_bitstream.md) — LSB-first bitstream read/write helpers.
- [03_message_table.md](03_message_table.md) — Bitstream message descriptor table (`PTR_DAT_005573c0`).
- [04_handshake_spec.md](04_handshake_spec.md) — GT2 connection handshake (`0x01`–`0x06`).
- [05_crypto_and_connect_data.md](05_crypto_and_connect_data.md) — Challenge transform & connect data.
- [06_dh_params_and_tea_encrypt.md](06_dh_params_and_tea_encrypt.md) — DH key exchange & 32-round TEA cipher.
- [07_game_packets.md](07_game_packets.md) — Game packet framing & CRC-32.
- [08_pregame_join_packets.md](08_pregame_join_packets.md) — Channel 0 nibble-shifted pre-game packets.
- [09_frame8_and_frame10.md](09_frame8_and_frame10.md) — Sample capture frames 8 & 10 analysis.
- [10_join_reject_and_frame8_tail.md](10_join_reject_and_frame8_tail.md) — Join rejection handling & frame 8 tail.
- [11_cdkey_and_auth.md](11_cdkey_and_auth.md) — Initial CD-key & auth trace.
- [12_client_updates_and_keepalive.md](12_client_updates_and_keepalive.md) — Bit-1 message loop, keepalive & timeout logic.
- [13_msg_0d_and_timeout.md](13_msg_0d_and_timeout.md) — Message `0x0d` / `0x34` schemas & timeout checks.
- [14_client_input_0d.md](14_client_input_0d.md) — Client input `0x0d` field breakdown.
- [15_control_flags_and_chat.md](15_control_flags_and_chat.md) — 10-bit `control_flags` & chat `0x0f`.
- [16_server_bitstream_messages.md](16_server_bitstream_messages.md) — Server-to-client bitstream messages.
- [17_server_updates_26_and_23.md](17_server_updates_26_and_23.md) — `0x26` movement gate & `0x23` reconciliation.
- [18_world_state_and_objects.md](18_world_state_and_objects.md) — World state & object replication overview.
- [19_object_pos_and_player_roster.md](19_object_pos_and_player_roster.md) — Object positions & player roster.
- [20_player_roster_and_object_creation.md](20_player_roster_and_object_creation.md) — Player roster & object creation (`0x1c`–`0x20`).
- [21_player_tracking_and_roster.md](21_player_tracking_and_roster.md) — Player tracking & slot state.
- [22_reason3_and_combat_hud.md](22_reason3_and_combat_hud.md) — Rejection reason `3` & combat HUD.
- [23_machine_index_and_multimsg.md](23_machine_index_and_multimsg.md) — Machine index & multi-message packets.
- [24_auto_machine_index_and_packet_loop.md](24_auto_machine_index_and_packet_loop.md) — Auto machine index & packet loop.
- [25_msg_29_bit_alignment.md](25_msg_29_bit_alignment.md) — Message `0x29` bit alignment.
- [26_roster_21_and_chat_0f.md](26_roster_21_and_chat_0f.md) — Roster `0x21` & chat `0x0f` verification.
- [27_string_codecs_and_21_verify.md](27_string_codecs_and_21_verify.md) — String codecs & `0x21` verification.
- [28_game_variant_and_21_parser.md](28_game_variant_and_21_parser.md) — `game_variant` inner schemas & Frame 9 decode.
- [29_map_checksum.md](29_map_checksum.md) — Dynamic `.map` CRC-32 checksum.
- [30_rcon_37_and_38.md](30_rcon_37_and_38.md) — RCON request `0x37` & response `0x38`.
- [31_scoreboard_and_game_engine.md](31_scoreboard_and_game_engine.md) — Scoreboards `0x10`–`0x15` & game engine.
- [32_player_lifecycle_and_events.md](32_player_lifecycle_and_events.md) — Player lifecycle & events.
- [33_event_enums_and_killfeed.md](33_event_enums_and_killfeed.md) — Event enums & killfeed analysis.
- [34_hud_and_killfeed_events.md](34_hud_and_killfeed_events.md) — HUD, chat `0x0f`, stats `0x15`, ping `0x34`/`0x35`.
- [35_master_protocol_index_and_kill_events.md](35_master_protocol_index_and_kill_events.md) — Master `0x00`–`0x38` index & `0x0e` vs `0x18`.
- [36_event_18_enum_table.md](36_event_18_enum_table.md) — Message `0x18` enum table.
- [37_hud_string_extraction.md](37_hud_string_extraction.md) — Verbatim `ui\multiplayer_game_text` strings.
- [38_world_objects_and_vehicles.md](38_world_objects_and_vehicles.md) — World objects & vehicle sync schemas.
- [39_unknown_messages_batch1.md](39_unknown_messages_batch1.md) — Remaining message schemas (batch 1).
- [40_unknown_messages_batch2.md](40_unknown_messages_batch2.md) — Remaining message schemas (batch 2).
- [41_map_rotation_and_postgame.md](41_map_rotation_and_postgame.md) — PGCR `0x16`, `sv_map_reset` `0x17` & map rotation.
- [42_codec_unpack_and_final_index.md](42_codec_unpack_and_final_index.md) — Packed codecs & `0x0b`/`0x0c` schemas.
- [43_kick_ban_reject_reasons.md](43_kick_ban_reject_reasons.md) — Kick, ban & rejection reason codes (`0x00`–`0x07`).
- [44_server_browser_and_master_queries.md](44_server_browser_and_master_queries.md) — GameSpy QR1/QR2/SB2 queries & heartbeats.
- [45_cdkey_validation.md](45_cdkey_validation.md) — GameSpy `gcd` CD-key validation protocol.
- [46_gamespy_crypto_and_cdkey_hash.md](46_gamespy_crypto_and_cdkey_hash.md) — `gsseckey` RC4, GameSpy Base64 & SB2 EnctypeX.
- [47_server_join_and_initial_snapshot.md](47_server_join_and_initial_snapshot.md) — Post-`0x0e` acceptance, initial world snapshot & first spawn.

## Artifacts

- [sample_packets.tsv](sample_packets.tsv) — Captured sample packet trace used across RE docs.
