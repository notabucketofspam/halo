@ECHO OFF
CD server
CALL build
TITLE server
node . --verbose
timeout /t 10
