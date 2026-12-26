@ECHO OFF
CD server
CALL build
TITLE server

REM SET DEBUG_COLLISION=1
node . --verbose

REM SET DEBUG_COLLISION=1&& node .
REM node . --verbose
timeout /t 10
