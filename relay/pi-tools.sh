#!/bin/sh
exec pi --tools "$VIA_PI_TOOLS" ${VIA_PI_NA:+-na} "$@"
