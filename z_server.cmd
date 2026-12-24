@ECHO OFF
CD server
CALL build
TITLE server
node . --verbose --snapshot-steps 6
REM node . --verbose
timeout /t 10
