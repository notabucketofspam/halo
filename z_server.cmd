@ECHO OFF
CD server
CALL build
TITLE server
node .
REM node . --verbose
timeout /t 10
