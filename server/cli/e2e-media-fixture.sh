#!/bin/sh
set -eu

mkdir -p /media/movies/'KinoLike Test Movie (2024)' /media/tv/'KinoLike Test Series (2024)'/'Season 01' /media/tv/'KinoLike Test Series (2024)'/'Season 02' /media/online-hls
printf '%s' '<movie><title>KinoLike Test Movie</title><year>2024</year><uniqueid type="tmdb" default="true">990001</uniqueid></movie>' > /media/movies/'KinoLike Test Movie (2024)'/'KinoLike Test Movie (2024).nfo'
printf '%s' '<tvshow><title>KinoLike Test Series</title><year>2024</year><uniqueid type="tmdb" default="true">990002</uniqueid></tvshow>' > /media/tv/'KinoLike Test Series (2024)'/tvshow.nfo

fixture() {
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i testsrc2=size=640x360:rate=24 \
    -f lavfi -i "sine=frequency=$1:sample_rate=48000" \
    -t "$2" -c:v mpeg4 -q:v 5 -c:a aac "$3"
}

fixture 440 10 /media/movies/'KinoLike Test Movie (2024)'/'KinoLike Test Movie (2024).mp4'
# Short legal fixtures keep the real browser tests within their finite timeout
# while still requiring a genuine HLS end event before auto-next can run.
fixture 550 5 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E01.mp4'
fixture 560 5 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E02.mp4'
fixture 570 5 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E10.mp4'
fixture 660 5 /media/tv/'KinoLike Test Series (2024)'/'Season 02'/'KinoLike Test Series - S02E01.mp4'
fixture 770 5 /media/tv/'KinoLike Test Series (2024)'/'Season 02'/'KinoLike Test Series - S02E02.mp4'

# The online-provider fixture is deliberately separate from Jellyfin.  It is
# served only by the in-network Lampac test double and lets Chromium exercise
# KinoLike's protected Phantom/VideoHUB HLS proxy without contacting Lampac.
hls() {
  mkdir -p "/media/online-hls/$1"
  ffmpeg -hide_banner -loglevel error -y -i "$2" -c copy -f hls -hls_time 1 -hls_list_size 0 \
    -hls_segment_filename "/media/online-hls/$1/segment-%03d.ts" "/media/online-hls/$1/index.m3u8"
}
hls movie /media/movies/'KinoLike Test Movie (2024)'/'KinoLike Test Movie (2024).mp4'
hls s01e01 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E01.mp4'
hls s01e02 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E02.mp4'
hls s01e10 /media/tv/'KinoLike Test Series (2024)'/'Season 01'/'KinoLike Test Series - S01E10.mp4'
hls s02e01 /media/tv/'KinoLike Test Series (2024)'/'Season 02'/'KinoLike Test Series - S02E01.mp4'
hls s02e02 /media/tv/'KinoLike Test Series (2024)'/'Season 02'/'KinoLike Test Series - S02E02.mp4'
touch /media/.ready
