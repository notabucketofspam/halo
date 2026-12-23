-- Halo CE (GT2 / GameSpy) Wireshark Lua Dissector for UDP Port 2304
--
-- How to load in Wireshark / tshark:
--   1. Command line (Wireshark GUI):
--        wireshark -X lua_script:tools/halo_ce.lua captures/halo_session.pcap
--   2. Command line (tshark):
--        tshark -X lua_script:tools/halo_ce.lua -r captures/halo_session.pcap
--   3. Persistent install:
--        Copy this file into your Wireshark Personal Lua Plugins folder
--        (Help -> About Wireshark -> Folders -> Personal Lua Plugins),
--        then press Ctrl+Shift+L (Analyze -> Reload Lua Plugins).
--
-- References:
--   docs/02_bitstream.md      (LSB-first, little-endian bitstream helpers)
--   docs/03_message_table.md  (GT2 outer framing & message dispatch tables)
--   docs/04_handshake_spec.md (Connection handshake wire format)

--------------------------------------------------------------------------------
-- 1. Bitstream Reader (mirrors haloceded.exe 0x004bbbd0 - 0x004bbe70)
--------------------------------------------------------------------------------
local Bitstream = {}
Bitstream.__index = Bitstream

-- Create a new bitstream reader over a Wireshark TvbRange or raw Lua byte array.
--   buf      : TvbRange or string of raw bytes
--   min_bit  : optional inclusive lower bound (default 0)
--   max_bit  : optional inclusive upper bound (default len*8 - 1)
function Bitstream.new(buf, min_bit, max_bit)
    local bytes = {}
    local len = 0
    if type(buf) == "string" then
        len = #buf
        for i = 1, len do
            bytes[i] = string.byte(buf, i)
        end
    else
        len = buf:len()
        for i = 0, len - 1 do
            bytes[i + 1] = buf(i, 1):uint()
        end
    end
    local self = setmetatable({}, Bitstream)
    self.buffer = bytes
    self.min_bit = min_bit or 0
    self.byte_offset = 0
    self.bit_offset = 0
    self.max_bit = max_bit or (len * 8 - 1)
    return self
end

function Bitstream:_advance_cursor(n)
    local cur = self.byte_offset * 8 + self.bit_offset
    local next_bit = cur + n
    if (next_bit >= self.min_bit and next_bit <= self.max_bit) or next_bit == self.max_bit + 1 then
        self.byte_offset = math.floor(next_bit / 8)
        self.bit_offset = next_bit % 8
    end
end

-- bitstream_read_bool (0x004bbe00): reads 1 LSB-first bit.
-- Returns (true, 0|1) on success, (false, nil) if out of bounds.
function Bitstream:read_bool()
    local cur = self.byte_offset * 8 + self.bit_offset
    if cur < self.min_bit or cur > self.max_bit then
        return false, nil
    end
    local b = self.buffer[self.byte_offset + 1] or 0
    local val = bit.band(bit.rshift(b, self.bit_offset), 1)
    self:_advance_cursor(1)
    return true, val
end

-- bitstream_read_bits_u32 (0x004bbe70): reads up to 32 LSB-first, little-endian bits.
-- If `prev` is provided and bit_count < 32, preserves upper bits like the original helper.
-- Returns (bit_count, value) on success, (0, prev) if out of bounds.
function Bitstream:read_bits_u32(bit_count, prev)
    local out = prev or 0
    if bit_count <= 0 or bit_count > 32 then
        return 0, out
    end
    local start_bit_off = self.bit_offset
    local start_byte_off = self.byte_offset
    local cur = start_byte_off * 8 + start_bit_off
    local end_bit = cur + bit_count - 1
    if end_bit < self.min_bit or end_bit > self.max_bit then
        return 0, out
    end

    local rem_in_first = 8 - start_bit_off
    local lead = (bit_count < rem_in_first) and bit_count or rem_in_first
    local remaining
    if lead == 8 then
        lead = 0
        remaining = bit_count
    else
        self:_advance_cursor(lead)
        remaining = bit_count - lead
    end

    local acc = 0
    local byte_idx = 0
    while remaining > 0 do
        local n = (remaining > 7) and 8 or remaining
        local mask = bit.lshift(1, n) - 1
        local b = self.buffer[self.byte_offset + 1] or 0
        acc = bit.bor(acc, bit.lshift(bit.band(b, mask), byte_idx * 8))
        self:_advance_cursor(n)
        remaining = remaining - n
        byte_idx = byte_idx + 1
    end

    local keep_mask = (bit_count < 32) and bit.lshift(0xFFFFFFFF, bit_count) or 0
    if lead == 0 then
        out = bit.bor(bit.band(out, keep_mask), acc)
    else
        local lead_mask = bit.lshift(1, lead) - 1
        local sb = self.buffer[start_byte_off + 1] or 0
        local lead_val = bit.band(bit.rshift(sb, start_bit_off), lead_mask)
        out = bit.bor(bit.band(out, keep_mask), lead_val, bit.lshift(acc, lead))
    end
    return bit_count, out
end

-- bitstream_read_bits (0x004bbbd0): reads `bit_count` bits in 32-bit chunks.
-- Returns (bits_read, table_of_u32_words).
function Bitstream:read_bits(bit_count)
    local words = {}
    local total = 0
    while total < bit_count do
        local chunk = bit_count - total
        if chunk > 32 then chunk = 32 end
        local got, val = self:read_bits_u32(chunk, 0)
        if got == 0 then break end
        words[#words + 1] = val
        total = total + got
    end
    return total, words
end

--------------------------------------------------------------------------------
-- 2. Protocol & Field Definitions
--------------------------------------------------------------------------------
local halo_proto = Proto("halo_ce", "Halo CE (GT2 / GameSpy)")

local RELIABLE_MSG_NAMES = {
    [0x00] = "Reliable App Message",
    [0x01] = "Client Challenge",
    [0x02] = "Server Challenge",
    [0x03] = "Client Response",
    [0x04] = "Connect Accept",
    [0x05] = "Connect Reject",
    [0x06] = "Connect Close",
}

local UNRELIABLE_MSG_NAMES = {
    [0x64] = "Standalone ACK",
    [0x65] = "Unreliable / Range ACK Control",
    [0x66] = "Ping Request",
    [0x67] = "Pong Response",
    [0x68] = "Control / Disconnect",
}

local ALL_MSG_NAMES = {}
for k, v in pairs(RELIABLE_MSG_NAMES) do ALL_MSG_NAMES[k] = v end
for k, v in pairs(UNRELIABLE_MSG_NAMES) do ALL_MSG_NAMES[k] = v end

local f = halo_proto.fields
-- Packet classification
f.kind = ProtoField.string("halo_ce.kind", "Packet Kind")

-- GameSpy query
f.gs_query = ProtoField.string("halo_ce.gamespy.query", "GameSpy Query String")
f.gs_magic = ProtoField.uint16("halo_ce.gamespy.magic", "GameSpy2 Magic", base.HEX)
f.gs_payload = ProtoField.bytes("halo_ce.gamespy.payload", "GameSpy2 Payload")

-- GT2 outer headers
f.magic = ProtoField.uint16("halo_ce.gt2.magic", "GT2 Magic", base.HEX)
f.msg_type = ProtoField.uint8("halo_ce.gt2.msg_type", "Message Type", base.HEX, ALL_MSG_NAMES)
f.serial = ProtoField.int16("halo_ce.gt2.serial", "Serial Number (BE16)", base.DEC)
f.expected_serial = ProtoField.int16("halo_ce.gt2.expected_serial", "Expected Serial / ACK (BE16)", base.DEC)
f.payload = ProtoField.bytes("halo_ce.gt2.payload", "Payload")

-- Normal / Unreliable game packet
f.escape_prefix = ProtoField.uint16("halo_ce.escape_prefix", "Escaped 0xFEFE Prefix", base.HEX)
f.encrypted_payload = ProtoField.bytes("halo_ce.encrypted_payload", "Encrypted Payload")
f.crc32 = ProtoField.uint32("halo_ce.crc32", "CRC32 (LE32)", base.HEX)

-- Handshake fields (docs/04_handshake_spec.md)
f.client_challenge = ProtoField.string("halo_ce.handshake.client_challenge", "Client Challenge (32B)")
f.client_challenge_resp = ProtoField.string("halo_ce.handshake.client_challenge_response", "Client Challenge Response (32B)")
f.server_challenge = ProtoField.string("halo_ce.handshake.server_challenge", "Server Challenge (32B)")
f.server_challenge_resp = ProtoField.string("halo_ce.handshake.server_challenge_response", "Server Challenge Response (32B)")
f.client_key_seed = ProtoField.bytes("halo_ce.handshake.client_key_seed", "Client Key Seed (16B)")
f.server_key_seed = ProtoField.bytes("halo_ce.handshake.server_key_seed", "Server Key Seed (16B)")
f.app_connect_data = ProtoField.bytes("halo_ce.handshake.app_connect_data", "App Connect Data")
f.reject_reason = ProtoField.bytes("halo_ce.handshake.reject_reason", "Reject Reason")
f.trailing_bytes = ProtoField.bytes("halo_ce.handshake.trailing_bytes", "Trailing Bytes")

-- Control fields (0x65 / 0x67)
f.ack_range_start = ProtoField.int16("halo_ce.ctrl.range_start", "ACK Range Start (BE16)", base.DEC)
f.ack_range_end = ProtoField.int16("halo_ce.ctrl.range_end", "ACK Range End (BE16)", base.DEC)
f.pong_magic = ProtoField.uint32("halo_ce.ctrl.pong_magic", "Pong Magic (LE32)", base.HEX)
f.pong_timestamp = ProtoField.uint32("halo_ce.ctrl.pong_timestamp", "Pong Timestamp (LE32)", base.DEC)

--------------------------------------------------------------------------------
-- 3. Dissector Helpers
--------------------------------------------------------------------------------
local function dissect_gamespy_query(tvb, pinfo, tree)
    local len = tvb:len()
    local b0 = tvb(0, 1):uint()
    if b0 == 0x5C then -- '\' GameSpy1 query string
        pinfo.cols.info = "GameSpy Query: " .. tvb(0, math.min(len, 64)):string()
        tree:add(f.kind, "GameSpy Query")
        tree:add(f.gs_query, tvb(0, len))
        return true
    elseif len >= 2 and tvb(0, 2):uint() == 0xFEFD then -- GameSpy2 query
        pinfo.cols.info = "GameSpy2 Query (" .. len .. " B)"
        tree:add(f.kind, "GameSpy2 Query")
        tree:add(f.gs_magic, tvb(0, 2))
        if len > 2 then
            tree:add(f.gs_payload, tvb(2, len - 2))
        end
        return true
    end
    return false
end

local function dissect_gt2_reliable(tvb, pinfo, tree)
    local len = tvb:len()
    if len < 7 then
        pinfo.cols.info = "GT2 Reliable (Malformed, len=" .. len .. ")"
        tree:add(f.kind, "GT2 Reliable (Too Short)")
        tree:add(f.magic, tvb(0, 2))
        return
    end

    local msg_type = tvb(2, 1):uint()
    local msg_name = RELIABLE_MSG_NAMES[msg_type] or string.format("Unknown (0x%02x)", msg_type)
    local serial = tvb(3, 2):int()
    local expected = tvb(5, 2):int()

    pinfo.cols.info = string.format("GT2 %s [seq=%d ack=%d]", msg_name, serial, expected)
    tree:add(f.kind, "GT2 Reliable")
    tree:add(f.magic, tvb(0, 2))
    tree:add(f.msg_type, tvb(2, 1))
    tree:add(f.serial, tvb(3, 2))
    tree:add(f.expected_serial, tvb(5, 2))

    local plen = len - 7
    if plen <= 0 then return end
    local ptvb = tvb(7, plen)

    if msg_type == 0x00 then -- Reliable App Message
        if plen >= 4 then
            tree:add(f.encrypted_payload, ptvb(0, plen - 4))
            tree:add_le(f.crc32, ptvb(plen - 4, 4))
        else
            tree:add(f.payload, ptvb)
        end
    elseif msg_type == 0x01 then -- Client Challenge (32+ bytes)
        if plen >= 32 then
            tree:add(f.client_challenge, ptvb(0, 32))
            if plen > 32 then
                tree:add(f.trailing_bytes, ptvb(32, plen - 32))
            end
        else
            tree:add(f.payload, ptvb)
        end
    elseif msg_type == 0x02 then -- Server Challenge (64 bytes)
        if plen >= 64 then
            tree:add(f.client_challenge_resp, ptvb(0, 32))
            tree:add(f.server_challenge, ptvb(32, 32))
            if plen > 64 then
                tree:add(f.trailing_bytes, ptvb(64, plen - 64))
            end
        else
            tree:add(f.payload, ptvb)
        end
    elseif msg_type == 0x03 then -- Client Response (48+ bytes)
        if plen >= 48 then
            tree:add(f.server_challenge_resp, ptvb(0, 32))
            tree:add(f.client_key_seed, ptvb(32, 16))
            if plen > 48 then
                tree:add(f.app_connect_data, ptvb(48, plen - 48))
            end
        else
            tree:add(f.payload, ptvb)
        end
    elseif msg_type == 0x04 then -- Connect Accept (16 bytes)
        if plen >= 16 then
            tree:add(f.server_key_seed, ptvb(0, 16))
            if plen > 16 then
                tree:add(f.trailing_bytes, ptvb(16, plen - 16))
            end
        else
            tree:add(f.payload, ptvb)
        end
    elseif msg_type == 0x05 then -- Connect Reject (variable)
        tree:add(f.reject_reason, ptvb)
    else
        tree:add(f.payload, ptvb)
    end
end

local function dissect_gt2_unreliable(tvb, pinfo, tree)
    local len = tvb:len()
    local msg_type = tvb(2, 1):uint()
    local msg_name = UNRELIABLE_MSG_NAMES[msg_type] or string.format("Unknown (0x%02x)", msg_type)

    pinfo.cols.info = string.format("GT2 %s", msg_name)
    tree:add(f.kind, "GT2 Unreliable / Control")
    tree:add(f.magic, tvb(0, 2))
    tree:add(f.msg_type, tvb(2, 1))

    local plen = len - 3
    if plen <= 0 then return end
    local ptvb = tvb(3, plen)

    if msg_type == 0x64 and plen == 2 then -- Standalone ACK
        local ack = ptvb(0, 2):int()
        pinfo.cols.info = string.format("GT2 Standalone ACK [ack=%d]", ack)
        tree:add(f.expected_serial, ptvb(0, 2))
    elseif msg_type == 0x65 and (plen == 2 or plen == 4) then -- Range ACK Control
        local start_seq = ptvb(0, 2):int()
        tree:add(f.ack_range_start, ptvb(0, 2))
        if plen == 4 then
            local end_seq = ptvb(2, 2):int()
            tree:add(f.ack_range_end, ptvb(2, 2))
            pinfo.cols.info = string.format("GT2 Range ACK [%d..%d]", start_seq, end_seq)
        else
            pinfo.cols.info = string.format("GT2 Range ACK [%d]", start_seq)
        end
    elseif msg_type == 0x67 and plen == 8 then -- Pong Response
        local pmagic = ptvb(0, 4):le_uint()
        local pts = ptvb(4, 4):le_uint()
        tree:add_le(f.pong_magic, ptvb(0, 4))
        tree:add_le(f.pong_timestamp, ptvb(4, 4))
        pinfo.cols.info = string.format("GT2 Pong [magic=0x%08x ts=%u]", pmagic, pts)
    else
        tree:add(f.payload, ptvb)
    end
end

local function dissect_game_packet(tvb, pinfo, tree)
    local len = tvb:len()
    local offset = 0
    if len >= 4 and tvb(0, 4):uint() == 0xFEFEFEFE then
        tree:add(f.escape_prefix, tvb(0, 2))
        offset = 2
    end

    local body_len = len - offset
    pinfo.cols.info = string.format("Game Packet (Unreliable, %d B)", body_len)
    tree:add(f.kind, "Game Engine Packet (Unreliable)")

    if body_len >= 4 then
        tree:add(f.encrypted_payload, tvb(offset, body_len - 4))
        tree:add_le(f.crc32, tvb(offset + body_len - 4, 4))
    elseif body_len > 0 then
        tree:add(f.payload, tvb(offset, body_len))
    end
end

--------------------------------------------------------------------------------
-- 4. Main Dissector Entry Point
--------------------------------------------------------------------------------
function halo_proto.dissector(tvb, pinfo, tree)
    local len = tvb:len()
    if len == 0 then return 0 end

    pinfo.cols.protocol = "HALO_CE"
    local subtree = tree:add(halo_proto, tvb(), "Halo CE Packet")

    -- GameSpy query strings / GameSpy2 queries
    if dissect_gamespy_query(tvb, pinfo, subtree) then
        return len
    end

    -- GT2 framed packets (magic 0xFE 0xFE, unless escaped as 0xFE 0xFE 0xFE 0xFE)
    if len >= 3 and tvb(0, 2):uint() == 0xFEFE then
        local is_escaped = (len >= 4 and tvb(0, 4):uint() == 0xFEFEFEFE)
        if not is_escaped then
            local msg_type = tvb(2, 1):uint()
            if msg_type < 8 then
                dissect_gt2_reliable(tvb, pinfo, subtree)
            else
                dissect_gt2_unreliable(tvb, pinfo, subtree)
            end
            return len
        end
    end

    -- Normal / unreliable game engine packet
    dissect_game_packet(tvb, pinfo, subtree)
    return len
end

local udp_port = DissectorTable.get("udp.port")
udp_port:add(2304, halo_proto)
