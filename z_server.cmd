@ECHO OFF
CALL build
TITLE server
node . --verbose
timeout /t 10
