# 20 — Complete Message Catalog, Player Roster & Object Creation (`PTR_DAT_005573c0`)

This document completes the scan of all 57 bitstream message descriptors in `PTR_DAT_005573c0` (`0x00`–`0x38`) in `haloceded.exe`, records the exact `FUN_004d93e0` send sites for player roster/spawn and object creation/deletion messages, and documents the Frame 14–15 (`0x02`) trailing-bits check.

---

## 1. Complete Message Descriptor Table (`0x00`–`0x38`)

Extracted from `haloceded.exe` via `DumpAllMsgDescsNamed.java` (inline type names read from `type_desc + 0x04`):

| ID | Descriptor VA | `max_count` | Header Table | `num_fields` | Body Field Type Names |
| --- | --- | --- | --- | --- | --- |
| `0x00` | `0x005ac0a8` | `1` | empty | `1` | `object_index` |
| `0x01` | `0x005a7078` | `1` | `0x005a6bf0` | `2` | `locality_reference_position`, `translational_velocity` |
| `0x02` | `0x005a6d40` | `1` | `0x005a6bf0` | `3` | `point3d`, `translational_velocity`, `angular_velocity` |
| `0x03` | `0x005a7458` | `1` | `0x005a6bf0` | `5` | `point3d`, `translational_velocity`, `integer_medium`, `integer_medium`, `fixed_width_6bits` |
| `0x04` | `0x005abe70` | `1` | `0x005abe08` | `4` | `grenade_counts`, `fixed_width_3bits`, `fixed_width_6bits`, `boolean` |
| `0x05` | `0x005aba90` | `1` | `0x005aba28` | `6` | `boolean`, `locality_reference_position`, `translational_velocity`, `angular_velocity`, `fixed_width_normal_8bit`, `fixed_width_normal_8bit` |
| `0x06` | `0x005a3ee8` | `1` | empty | `3` | `definition_index`, `integer_small`, `integer_medium` |
| `0x07` | `0x00599748` | `1` | empty | `4` | `integer_small`, `integer_large`, `player_index`, `integer_large` |
| `0x08` | `0x005997c0` | `1` | empty | `12` | `player_index`, `object_index`, `integer_large`, `object_index`, `integer_medium`, `object_index`, `object_index`, `object_index`, `object_index`, `integer_medium`, `integer_medium`, `integer_medium` |
| `0x09` | `0x005abc50` | `1` | empty | `2` | `object_index`, `boolean` |
| `0x0a` | `0x005998b8` | `1` | empty | `6` | `player_index`, `integer_large`, `object_index`, `integer_medium`, `integer_medium`, `object_index` |
| `0x0b` | `0x00598230` | `1` | empty | `6` | `integer_large`, `object_index`, `damage_data_flags`, `vector3d`, `real`, `real` |
| `0x0c` | `0x005abca8` | `1` | empty | `12` | `object_index`, `boolean`, `boolean`, `boolean`, `boolean`, `boolean`, `boolean`, `boolean`, `integer_medium`, `real`, `vector2d`, `integer_large` |
| `0x0d` | `0x005a92a0` | `1` | `0x005a9274` | `9` | `update_tick_count`, `control_flags`, `real`, `real`, `digital_throttle`, `fixed_width_1bit`, `fixed_width_weapon_index`, `fixed_width_grenade_index`, `integer_medium` |
| `0x0e` | `0x00599978` | `1` | empty | `3` | `player_index`, `integer_medium`, `integer_medium` |
| `0x0f` | `0x005a3e00` | `1` | empty | `3` | `integer_small`, `integer_small`, `hud_chat_message_ptr` |
| `0x10` | `0x005995f0` | `1` | empty | `2` | `slayer_score_array`, `slayer_score_array` |
| `0x11` | `0x00598df0` | `1` | `0x00598dc8` | `2` | `ctf_score_array`, `integer_small` |
| `0x12` | `0x00599410` | `1` | empty | `3` | `oddball_score_array`, `oddball_score_array`, `oddball_score_array` |
| `0x13` | `0x00598f70` | `1` | empty | `2` | `king_score_array`, `integer_large` |
| `0x14` | `0x005994f0` | `1` | empty | `5` | `race_score_array`, `race_score_array`, `race_score_array`, `integer_large`, `integer_large` |
| `0x15` | `0x00598ac8` | `1` | `0x00598a9c` | `17` | `integer_medium` ×14, `integer_large`, `boolean`, `real` |
| `0x16` | `0x00598c10` | `1` | empty | `1` | `integer_large` |
| `0x17` | `0x00598c58` | `1` | empty | `1` | `boolean` |
| `0x18` | `0x00598a08` | `1` | empty | `3` | `player_index`, `integer_large`, `integer_large` |
| `0x19` | `0x005992d8` | `1` | empty | `1` | `integer_large` |
| `0x1a` | `0x005996d0` | `1` | empty | `2` | `integer_small`, `integer_small` |
| `0x1b` | `0x005abda0` | `1` | empty | `3` | `object_index`, `object_index`, `boolean` |
| `0x1c` | `0x005abb28` | `1` | empty | `15` | `definition_index`, `object_index`, `integer_medium`, `player_index`, `object_index` ×5, `integer_small`, `point3d`, `fixed_width_normal_8bit` ×2, `translational_velocity`, `angular_velocity` |
| `0x1d` | `0x005abf60` | `1` | empty | `17` | `definition_index`, `object_index`, `integer_medium`, `player_index`, `object_index`, `fixed_width_normal_8bit` ×2, `object_change_colors`, `boolean`, `fixed_width_6bits`, `integer_small`, `point3d`, `translational_velocity`, `grenade_counts`, `fixed_width_3bits`, `fixed_width_6bits`, `boolean` |
| `0x1e` | `0x005a6f90` | `1` | empty | `11` | `definition_index`, `object_index`, `integer_medium`, `player_index`, `object_index`, `fixed_width_normal_8bit` ×2, `angular_velocity`, `integer_small`, `locality_reference_position`, `translational_velocity` |
| `0x1f` | `0x005a6c48` | `1` | empty | `12` | `definition_index`, `object_index`, `integer_medium`, `player_index`, `object_index`, `integer_large`, `fixed_width_normal_8bit` ×2, `integer_small`, `point3d`, `translational_velocity`, `angular_velocity` |
| `0x20` | `0x005a7320` | `1` | empty | `16` | `definition_index`, `object_index`, `integer_medium`, `player_index`, `object_index`, `integer_large`, `fixed_width_normal_8bit` ×2, `integer_small`, `point3d`, `translational_velocity`, `integer_medium`, `integer_medium`, `fixed_width_6bits`, `integer_medium`, `integer_medium` |
| `0x21` | `0x005a96a0` | `1` | empty | `11` | `network_game_name`, `network_map`, `game_variant`, `integer_small`, `integer_small`, `integer_medium`, `integer_medium`, `network_game_players`, `integer_large`, `integer_large`, `integer_large` |
| `0x22` | `0x005ac238` | `1` | empty | `2` | `integer_small`, `parameters_protocol_array` |
| `0x23` | `0x005aa9d8` | `1` | empty | `3` | `local_player_update_sequence_number`, `update_id`, `point3d` |
| `0x24` | `0x005aaa40` | `1` | empty | `8` | `local_player_update_sequence_number`, `update_id`, `object_index`, `locality_reference_position`, `translational_velocity`, `angular_velocity`, `fixed_width_normal_8bit` ×2 |
| `0x25` | `0x005aab40` | `1` | `0x005aaaf8` | `7` | `update_tick_count`, `control_flags`, `fixed_width_normal_8bit`, `digital_throttle`, `fixed_width_1bit`, `fixed_width_weapon_index`, `fixed_width_grenade_index` |
| `0x26` | `0x005aabe8` | `16` | `0x005aaaf8` | `7` | Same as `0x25` (batched up to 16 entries) |
| `0x27` | `0x005aacd8` | `1` | `0x005aac90` | `1` | `locality_reference_position` |
| `0x28` | `0x005aad20` | `1` | `0x005aac90` | `6` | `object_index`, `locality_reference_position`, `translational_velocity`, `angular_velocity`, `fixed_width_normal_8bit` ×2 |
| `0x29` | `0x005aae10` | `1` | `0x005aadb8` | `8` | `update_tick_count`, `control_flags`, `fixed_width_normal_8bit`, `digital_throttle`, `fixed_width_1bit`, `fixed_width_weapon_index`, `fixed_width_grenade_index`, `locality_reference_position` |
| `0x2a` | `0x005aaec8` | `1` | `0x005aadb8` | `13` | `update_tick_count`, `control_flags`, `fixed_width_normal_8bit`, `digital_throttle`, `fixed_width_1bit`, `fixed_width_weapon_index`, `fixed_width_grenade_index`, `object_index`, `locality_reference_position`, `translational_velocity`, `angular_velocity`, `fixed_width_normal_8bit` ×2 |
| `0x2b` | `0x005a71b8` | `1` | empty | `4` | `object_index`, `integer_medium`, `integer_medium`, `integer_medium` |
| `0x2c` | `0x005a7150` | `1` | empty | `3` | `object_index`, `integer_medium`, `integer_medium` |
| `0x2d` | `0x005a7230` | `1` | empty | `4` | `object_index`, `integer_medium`, `integer_medium`, `integer_medium` |
| `0x2e` | `0x005a72a8` | `1` | empty | `4` | `object_index`, `integer_medium`, `integer_medium`, `integer_medium` |
| `0x2f` | `0x00598998` | `1` | empty | `3` | `object_index`, `integer_large`, `integer_medium` |
| `0x30` | `0x005a6eb8` | `1` | empty | `2` | `object_index`, `point3d` |
| `0x31` | `0x005ac0f0` | `1` | empty | `3` | `object_index`, `real`, `fixed_width_normal_16bit` |
| `0x32` | `0x005ac158` | `1` | empty | `3` | `object_index`, `fixed_width_6bits`, `boolean` |
| `0x33` | `0x005a6f28` | `1` | empty | `3` | `object_index`, `object_index`, `integer_medium` |
| `0x34` | `0x005a8e18` | `1` | empty | `1` | `integer_small` |
| `0x35` | `0x005aa4a8` | `16` | empty | `2` | `integer_small`, `integer_large` |
| `0x36` | `0x005aa840` | `1` | empty | `1` | `motd_text` |
| `0x37` | `0x005aa680` | `1` | empty | `2` | `rcon_password`, `rcon_command` |
| `0x38` | `0x005aa748` | `1` | empty | `1` | `rcon_response` |

---

## 2. Key `FUN_004d93e0` Send Sites

### Player Roster / Join / Spawn
| Msg ID | Role | Call Site | Function |
| --- | --- | --- | --- |
| `0x21` | Server settings & initial player roster (`network_game_players`) | `0x004cbb25`, `0x004c9add`, `0x004cc5e7` | `FUN_004cb8a0`, `FUN_004c9a90`, `FUN_004cc5b0` |
| `0x07` | Player join / event (`player_index`, flags, ids) | `0x00471fcf` | `FUN_00471f70` |
| `0x08` | Player spawn / player-to-biped binding (`player_index` + 6× `object_index`) | `0x004721a1` | `FUN_00472020` |
| `0x0a` | Player state / death / respawn (`player_index`, `object_index` ×2) | `0x0047363f` | `FUN_00473590` |

### Object / Biped Creation & Deletion
| Msg ID | Role | Call Site | Function |
| --- | --- | --- | --- |
| `0x00` | Object deletion (`[object_index]`) | `0x004e0322` | `FUN_004e02d0` |
| `0x1c` | Child / attached object creation (`definition_index`, `object_index`, 5× child `object_index`, pos/rot/vel) | `0x0052405f` | (unframed helper) |
| `0x1d` | Biped / unit creation (`object_change_colors`, `grenade_counts`, `player_index`, `object_index`, pos/vel) | `0x0050d110` | `FUN_0050cef0` |
| `0x1e` | Vehicle / unit creation with `locality_reference_position` | `0x004ada73` | `FUN_004ad900` |
| `0x1f` | Generic object creation (`definition_index`, `object_index`, `point3d`, `translational_velocity`, `angular_velocity`) | `0x004a8b8e` | `FUN_004a8a10` |
| `0x20` | Equipment / weapon / device creation (`definition_index`, `object_index`, `point3d`, `translational_velocity`, state ints) | `0x004b29e1` | `FUN_004b2840` |

---

## 3. Message `0x00` & Frame 14–15 (`0x02`) Trailing Bits

- **Message `0x00` (`0x005ac0a8`)**: `max_count = 1`, empty header, `num_fields = 1`, body = `[object_index]`. Sent from `FUN_004e02d0` (`0x004e0322`). This is the object deletion message.
- **Frame 14–15 trailing 47 bits**:
  - Frame 14: `00000000000011111111111111111111111111111110000`
  - Frame 15: `00000000000011111111111111111111111111111110011`
  - Both begin with `0000000` (`hflag=0, msg_type=0x00`), followed by a 31-bit run of `1`s (`0x7fffffff`) and 4 varying trailing bits (`0000` / `0011`).
  - Because `0x00` only has a single 9-bit `object_index` field (which would leave 31 trailing bits) and is sent for object deletion rather than paired with consecutive `0x02` updates for `object_index = 19`, these 47 bits are **not** a second back-to-back bitstream message.
