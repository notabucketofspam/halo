@ECHO OFF
CD server
CALL build
TITLE server
node . --verbose --snapshot-steps 6
timeout /t 10
